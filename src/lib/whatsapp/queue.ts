// Cola de envíos de WhatsApp: encola recordatorios, reclama filas y envía con revalidación.
// Nunca registra teléfonos, nombres ni contenido clínico.
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { maskDocument, templateName } from "@/lib/mask";
import { addDays, caracasInstant, dateKey, formatDay, formatTime } from "@/lib/time";
import { sendTemplate } from "./client";
import { toWaPhone } from "./phone";
import { TEMPLATES, buildTemplatePayload, type TemplateKind, type TemplateVars } from "./templates";

const MIN = 60_000;
const HOUR = 60 * MIN;
const ACTIVE = ["Pendiente", "Confirmada"];
const SENT = ["sent", "delivered", "read"];
const LEAD_MS = 15 * MIN;
const PER_CLINIC_PER_HOUR = 30;
const GLOBAL_PER_HOUR = 60;
const CLAIM_CHUNK = 10;
/** Esperas antes del 2.º y 3.er intento. El valor de 30 min no se usa: con 3 intentos solo hay 2 esperas. */
const BACKOFF_MIN = [2, 10, 30];
const MAX_ATTEMPTS = 3;
const STUCK_MS = 10 * MIN;
const AUTH_COOLDOWN_MS = 30 * MIN;
const WINDOWS = [
  { kind: "r24" as const, from: 23 * HOUR, to: 25 * HOUR },
  { kind: "r2" as const, from: 90 * MIN, to: 150 * MIN },
];

export type WaRow = {
  id: string;
  clinic_id: string;
  appointment_id: string | null;
  patient_id: string | null;
  kind: TemplateKind;
  to_phone: string;
  appt_starts_at: Date | string;
  attempts: number;
};

export type TickResult = {
  disabled?: true;
  halted?: "auth" | "disabled";
  enqueued: { r24: number; r2: number };
  sent: number;
  retried: number;
  failed: number;
  skipped: number;
};

type CandidateRow = {
  id: string;
  clinic_id: string;
  patient_id: string;
  starts_at: Date | string;
  phone: string | null;
  guardian_phone: string | null;
  clinic_name: string;
};

type CurRow = {
  status: string;
  starts_at: Date | string;
  full_name: string;
  id_type: string | null;
  id_number: string | null;
  guardian_name: string | null;
  phone: string | null;
  guardian_phone: string | null;
  whatsapp_opt_in: boolean | null;
  clinic_name: string;
};

let authHaltedAt: number | null = null;

const iso = (value: number | string | Date) => new Date(value).toISOString();

export function queueEnabled(): boolean {
  return process.env.WHATSAPP_ENABLED === "true";
}

/** Si WHATSAPP_TEST_ALLOWLIST está definida (aunque sea vacía), solo se encola para esos números. Falla cerrado. */
function allowlist(): Set<string> | null {
  const raw = process.env.WHATSAPP_TEST_ALLOWLIST;
  if (raw === undefined) return null;
  return new Set(
    raw
      .split(",")
      .map((s) => toWaPhone(s.trim()))
      .filter((x): x is string => x !== null),
  );
}

/** Antes de cualquier envío (cola y respuestas): el interruptor y la lista de prueba. */
export function canReply(to: string): boolean {
  const allow = allowlist();
  return queueEnabled() && (!allow || allow.has(to));
}

/** Destinatario: misma regla que contactOf (reminders.ts): teléfono del paciente; si no tiene, el del representante. */
export function recipientOf(row: { phone: string | null; guardian_phone: string | null }): string | null {
  const raw = row.phone || !row.guardian_phone ? row.phone : row.guardian_phone;
  return toWaPhone(raw ?? "");
}

/** Nombre y documento para {{1}}, con la misma regla de destinatario que contactOf. */
function recipientName(row: Pick<CurRow, "phone" | "guardian_phone" | "full_name" | "guardian_name" | "id_type" | "id_number">): string {
  const doc = maskDocument(row.id_number, row.id_type);
  return row.phone || !row.guardian_phone ? templateName(row.full_name, "", doc) : templateName(row.guardian_name ?? "", row.full_name, doc);
}

async function optedOutPhones(): Promise<Set<string>> {
  return new Set((await sql<{ phone: string }>("select phone from wa_optout")).map((r) => r.phone));
}

/** Encola r24 (23–25 h antes) y r2 (1 h 30 – 2 h 30 antes) para citas activas. Idempotente por clave única. */
export async function enqueueDue(now: Date = new Date()): Promise<{ r24: number; r2: number }> {
  const counts = { r24: 0, r2: 0 };
  // Consultorios con puente WhatsApp Web activo: sus filas llevan transporte 'baileys' y las envía wa-worker.
  const baileys = new Set((await sql<{ clinic_id: string }>("select clinic_id from wa_sessions where enabled")).map((r) => r.clinic_id));
  const cloud = queueEnabled();
  if (!cloud && baileys.size === 0) return counts;
  const allow = allowlist();
  const optout = await optedOutPhones();
  const rows = await sql<CandidateRow>(
    `select a.id, a.clinic_id, a.patient_id, a.starts_at, p.phone, p.guardian_phone, c.name as clinic_name
     from appointments a join patients p on p.id = a.patient_id join clinics c on c.id = a.clinic_id
     where a.status = any($1) and p.whatsapp_opt_in = true and a.starts_at >= $2 and a.starts_at <= $3`,
    [ACTIVE, iso(now.getTime() + 90 * MIN), iso(now.getTime() + 25 * HOUR)],
  );
  for (const row of rows) {
    if (!row.clinic_name || !row.clinic_name.trim()) continue;
    const transport = baileys.has(row.clinic_id) ? "baileys" : "cloud";
    if (transport === "cloud" && !cloud) continue;
    const to = recipientOf(row);
    if (!to || optout.has(to) || (allow && !allow.has(to))) continue;
    const delta = new Date(row.starts_at).getTime() - now.getTime();
    const win = WINDOWS.find((w) => delta >= w.from && delta <= w.to);
    if (!win) continue;
    const inserted = await sql<{ id: string }>(
      `insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, status, transport)
       values ($1,$2,$3,$4,$5,$6,$7,$8,'queued',$9)
       on conflict (appointment_id, kind, appt_starts_at) do nothing returning id`,
      [randomUUID(), row.clinic_id, row.id, row.patient_id, win.kind, to, iso(row.starts_at), TEMPLATES[win.kind].name, transport],
    );
    if (inserted.length) counts[win.kind]++;
  }
  return counts;
}

/** Reclama filas listas. Antes devuelve a 'queued' las atascadas en 'sending' hace más de 10 min. */
export async function claimBatch(limit: number, now: Date = new Date(), excludeClinics: string[] = []): Promise<WaRow[]> {
  await sql("update wa_outbound set status='queued' where status='sending' and transport='cloud' and next_attempt_at < $1::timestamptz", [
    iso(now.getTime() - STUCK_MS),
  ]);
  return sql<WaRow>(
    `update wa_outbound set status='sending', attempts=attempts+1, next_attempt_at=$2::timestamptz
     where id in (select id from wa_outbound where status='queued' and transport='cloud' and next_attempt_at <= $2::timestamptz and clinic_id <> all($3)
                  order by next_attempt_at limit $1 for update skip locked)
     returning *`,
    [limit, iso(now), excludeClinics],
  );
}

/** Marca como skipped las filas que ya no se pueden mandar a tiempo. */
async function skipUnsendable(now: Date): Promise<number> {
  const rows = await sql<{ id: string }>(
    `update wa_outbound set status='skipped' where status='queued' and kind <> 'ack_thanks' and kind not like 'booking\\_%' and kind not like 'waitlist\\_%'
       and appt_starts_at <= $1::timestamptz + (case when kind in ('r24','r2') then interval '15 minutes' else interval '0' end)
     returning id`,
    [iso(now)],
  );
  return rows.length;
}

async function release(id: string): Promise<void> {
  await sql("update wa_outbound set status='queued', attempts=greatest(attempts-1, 0) where id=$1", [id]);
}

async function failRow(id: string, code: string | undefined, title: string | undefined): Promise<void> {
  await sql("update wa_outbound set status='failed', error_code=$2, error_title=$3 where id=$1", [id, code ?? null, title ?? null]);
}

type Outcome = { sent?: boolean; halt?: "auth" | "disabled" };

async function processRow(row: WaRow, now: Date, res: TickResult): Promise<Outcome> {
  const skip = async (): Promise<Outcome> => {
    await sql("update wa_outbound set status='skipped' where id=$1", [row.id]);
    res.skipped++;
    return {};
  };
  if (!row.appointment_id) return skip();

  const cur: CurRow | undefined = (
    await sql<CurRow>(
      `select a.status, a.starts_at, p.full_name, p.id_type, p.id_number, p.guardian_name, p.phone, p.guardian_phone, p.whatsapp_opt_in, c.name as clinic_name
       from appointments a join patients p on p.id = a.patient_id join clinics c on c.id = a.clinic_id where a.id = $1`,
      [row.appointment_id],
    )
  )[0];
  if (!cur) return skip();

  const statusOk = row.kind === "cancel" ? cur.status === "Cancelada" : ACTIVE.includes(cur.status);
  if (!statusOk || cur.whatsapp_opt_in !== true) return skip();
  if (row.kind !== "cancel" && new Date(cur.starts_at).getTime() <= now.getTime() + LEAD_MS) return skip();
  if ((await sql("select 1 as x from wa_optout where phone=$1", [row.to_phone])).length > 0) return skip();
  const clinic = (cur.clinic_name ?? "").trim();
  if (!clinic) return skip();

  const when = new Date(row.appt_starts_at);
  const vars: TemplateVars = {
    first: recipientName(cur),
    clinic: cur.clinic_name,
    time: formatTime(when),
    ...(row.kind === "r2" ? {} : { date: formatDay(dateKey(when)) }),
  };
  let payload: ReturnType<typeof buildTemplatePayload>;
  try {
    payload = buildTemplatePayload(row.kind, row.to_phone, vars, row.id);
  } catch {
    return skip();
  }

  // La lista se mira otra vez al salir: la fila pudo encolarse antes de ponerla, o copiar el número de un envío anterior.
  if (!canReply(row.to_phone)) return skip();

  const result = await sendTemplate(payload);
  if (result.ok) {
    await sql("update wa_outbound set status='sent', wamid=$2, sent_at=$3::timestamptz where id=$1", [row.id, result.wamid, iso(now)]);
    res.sent++;
    return { sent: true };
  }
  if (result.kind === "disabled") {
    await release(row.id);
    return { halt: "disabled" };
  }
  if (result.kind === "auth") {
    await failRow(row.id, result.code, result.title);
    authHaltedAt = now.getTime();
    res.failed++;
    return { halt: "auth" };
  }
  if (result.kind === "transient" && row.attempts < MAX_ATTEMPTS) {
    const wait = (BACKOFF_MIN[row.attempts - 1] ?? 30) * MIN;
    await sql("update wa_outbound set status='queued', next_attempt_at=$2::timestamptz, error_code=$3, error_title=$4 where id=$1", [
      row.id,
      iso(now.getTime() + wait),
      result.code ?? null,
      result.title ?? null,
    ]);
    res.retried++;
    return {};
  }
  await failRow(row.id, result.code, result.title);
  res.failed++;
  return {};
}

/** Un tick: encola, aplica ventana horaria y límites, y envía. Devuelve solo contadores. */
export async function runTick(now: Date = new Date()): Promise<TickResult> {
  if (!queueEnabled()) {
    // Cloud apagado: solo se encolan los consultorios con puente WhatsApp Web (los envía wa-worker, no este tick).
    await enqueueDue(now);
    return { disabled: true } as TickResult;
  }
  const res: TickResult = { enqueued: { r24: 0, r2: 0 }, sent: 0, retried: 0, failed: 0, skipped: 0 };
  if (authHaltedAt !== null && now.getTime() - authHaltedAt < AUTH_COOLDOWN_MS) return { ...res, halted: "auth" };

  res.enqueued = await enqueueDue(now);
  res.skipped += await skipUnsendable(now);

  // Caracas es UTC-4 fijo: la hora local es la UTC desplazada.
  const caracasHour = new Date(now.getTime() - 4 * HOUR).getUTCHours();
  const inWindow = caracasHour >= 8 && caracasHour < 20;
  if (!inWindow) {
    const open = caracasHour >= 20 ? caracasInstant(addDays(dateKey(now), 1), "08:00") : caracasInstant(dateKey(now), "08:00");
    // Fuera de ventana no se envía; lo que no llegue a 60 min de la cita al abrir, se descarta.
    const rows = await sql<{ id: string }>(
      "update wa_outbound set status='skipped' where status='queued' and transport='cloud' and kind <> 'cancel' and appt_starts_at < $1::timestamptz returning id",
      [iso(open!.getTime() + HOUR)],
    );
    res.skipped += rows.length;
    return res;
  }

  const perClinic = new Map<string, number>();
  const hourly = await sql<{ clinic_id: string; n: number }>(
    "select clinic_id, count(*)::int as n from wa_outbound where transport='cloud' and sent_at > $1::timestamptz group by clinic_id",
    [iso(now.getTime() - HOUR)],
  );
  for (const r of hourly) perClinic.set(r.clinic_id, r.n);
  let total = [...perClinic.values()].reduce((a, b) => a + b, 0);

  while (total < GLOBAL_PER_HOUR) {
    const full = [...perClinic].filter(([, n]) => n >= PER_CLINIC_PER_HOUR).map(([c]) => c);
    const batch = await claimBatch(Math.min(GLOBAL_PER_HOUR - total, CLAIM_CHUNK), now, full);
    if (batch.length === 0) break;
    for (let i = 0; i < batch.length; i++) {
      const row = batch[i];
      if ((perClinic.get(row.clinic_id) ?? 0) >= PER_CLINIC_PER_HOUR) {
        await release(row.id);
        continue;
      }
      const outcome = await processRow(row, now, res);
      if (outcome.sent) {
        total++;
        perClinic.set(row.clinic_id, (perClinic.get(row.clinic_id) ?? 0) + 1);
      }
      if (outcome.halt) {
        for (const rest of batch.slice(i + 1)) await release(rest.id);
        res.halted = outcome.halt;
        return res;
      }
    }
  }
  return res;
}

/** Cancelación: marca como skipped los recordatorios pendientes y encola 'cancel' si ya se envió uno.
 * Con reschedule:true solo hace lo primero (la cita nueva genera su propio recordatorio; Meta no admite 'cancel' en reprogramación).
 * Con el puente WhatsApp Web activo el aviso lleva transport 'baileys' (no depende de Meta). */
export async function enqueueCancel(appointmentId: string, opts: { reschedule?: boolean } = {}): Promise<number> {
  const cloud = queueEnabled();
  const [bridge] = await sql<{ dry_run: boolean }>(
    "select w.dry_run from wa_sessions w join appointments a on a.clinic_id = w.clinic_id where a.id = $1 and w.enabled",
    [appointmentId],
  );
  // Con Meta apagado solo se tocan las filas del puente (aunque ya lo hayan apagado).
  await sql(
    "update wa_outbound set status='skipped' where appointment_id=$1 and status='queued' and kind in ('r24','r2') and ($2::boolean or transport='baileys')",
    [appointmentId, cloud],
  );
  if (opts.reschedule || (!cloud && !bridge)) return 0;
  // En modo prueba los recordatorios quedan 'skipped/dry_run': cuentan para simular también el aviso.
  const simulated = bridge !== undefined && bridge.dry_run !== false;
  const sent = (
    await sql<{ to_phone: string; clinic_id: string; patient_id: string; starts_at: Date | string; whatsapp_opt_in: boolean | null }>(
      `select o.to_phone, a.clinic_id, a.patient_id, a.starts_at, p.whatsapp_opt_in
       from wa_outbound o join appointments a on a.id = o.appointment_id and a.clinic_id = o.clinic_id join patients p on p.id = a.patient_id
       where o.appointment_id = $1 and o.kind in ('r24','r2') and (o.status = any($2) or ($3::boolean and o.status = 'skipped' and o.error_code = 'dry_run'))
       order by o.sent_at desc nulls last limit 1`,
      [appointmentId, SENT, simulated],
    )
  )[0];
  if (!sent || sent.whatsapp_opt_in !== true) return 0;
  const allow = allowlist();
  if (bridge && allow && !allow.has(sent.to_phone)) return 0;
  const inserted = await sql<{ id: string }>(
    `insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, status, transport)
     values ($1,$2,$3,$4,'cancel',$5,$6,$7,'queued',$8)
     on conflict (appointment_id, kind, appt_starts_at) do nothing returning id`,
    [randomUUID(), sent.clinic_id, appointmentId, sent.patient_id, sent.to_phone, iso(sent.starts_at), TEMPLATES.cancel.name, bridge ? "baileys" : "cloud"],
  );
  return inserted.length;
}
