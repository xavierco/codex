// Acciones de los botones del recordatorio. Sin IA: el identificador (UUID del envío) se verifica contra
// el teléfono remitente, la clínica y la hora de la cita que se recordó.
import { assertFree, rescheduleIn } from "../appointments";
import { audit, type User, UserError } from "../core";
import { type Query, sql } from "../db";
import { maskDocument } from "../mask";
import { greeting } from "../messages";
import { daySchedule, freeSlots } from "../schedule";
import { dateKey, formatDay, formatTime, timeKey } from "../time";
import { sendTemplate, type SessionPayload } from "./client";
import { SLOT_RE } from "./parse";
import { canReply } from "./queue";

export type Target = {
  outboundId: string;
  appointmentId: string;
  clinicId: string;
  createdBy: string;
  reason: string;
  minutes: number;
  doctorId: string | null;
  /** Pendiente o confirmada a futuro, o cancelada por el paciente hace menos de 24 h. */
  movable: boolean;
};

export type Reply =
  | { kind: "moved"; to: string; start: Date; clinicId: string; appointmentId: string }
  | { kind: "options"; to: string; outboundId: string; taken: boolean };

const BY_PATIENT = "Cancelada por el paciente (WhatsApp)";

async function findTarget(query: Query, from: string, outboundId: string): Promise<Target | null> {
  const [row] = await query<Omit<Target, "minutes" | "movable"> & { status: string; starts_at: Date; ends_at: Date; reopen: boolean }>(
    `select o.id as "outboundId", a.id as "appointmentId", a.clinic_id as "clinicId", a.created_by as "createdBy",
       a.reason, a.status, a.starts_at, a.ends_at, a.doctor_id as "doctorId",
       coalesce(a.status='Cancelada' and a.cancel_reason=$3 and a.updated_at > now() - interval '24 hours'
         and not exists (select 1 from appointments n where n.rescheduled_from=a.id), false) as reopen
     from wa_outbound o join appointments a on a.id = o.appointment_id and a.clinic_id = o.clinic_id
     where o.id=$1 and o.to_phone=$2 and o.kind in ('r24','r2') and a.starts_at = o.appt_starts_at`,
    [outboundId, from, BY_PATIENT],
  );
  if (!row) return null;
  const { status, starts_at, ends_at, reopen, ...rest } = row;
  const start = new Date(starts_at).getTime();
  return {
    ...rest,
    minutes: Math.round((new Date(ends_at).getTime() - start) / 60_000),
    movable: reopen || ((status === "Pendiente" || status === "Confirmada") && start > Date.now()),
  };
}

/** Bloquea la agenda del consultorio (mismo candado que el panel) y devuelve la cita del botón. */
export async function lockedTarget(query: Query, from: string, outboundId: string): Promise<Target | null> {
  await query("select pg_advisory_xact_lock(hashtext(clinic_id)) from wa_outbound where id=$1 and to_phone=$2", [outboundId, from]);
  return findTarget(query, from, outboundId);
}

/** El paciente actúa en nombre propio; la auditoría exige un usuario, así que se anota el que creó la cita. */
const actor = (t: Target) => ({ clinicId: t.clinicId, id: t.createdBy }) as User;

const skipQueued = (query: Query, appointmentId: string) =>
  query("update wa_outbound set status='skipped' where appointment_id=$1 and status='queued'", [appointmentId]);

export async function cancelByPatient(query: Query, t: Target): Promise<boolean> {
  const rows = await query(
    `update appointments set status='Cancelada', cancel_reason=$2, updated_at=now(),
       waitlist_pending = exists (select 1 from wa_sessions w where w.clinic_id=appointments.clinic_id and w.enabled)
     where id=$1 and status in ('Pendiente','Confirmada','En camino') and starts_at > now() returning id`,
    [t.appointmentId, BY_PATIENT],
  );
  if (!rows.length) return false;
  await skipQueued(query, t.appointmentId);
  await audit(query, actor(t), "cita_estado", "appointment", t.appointmentId, BY_PATIENT);
  return true;
}

/** ¿La hora elegida sigue dentro del horario del consultorio y libre? */
export async function slotOffered(from: string, payload: string | undefined): Promise<boolean> {
  const m = SLOT_RE.exec(payload ?? "");
  if (!m) return false;
  const t = await findTarget(sql, from, m[1]);
  if (!t?.movable) return false;
  const start = new Date(Number(m[2]) * 1000);
  if (start.getTime() <= Date.now()) return false;
  const day = await daySchedule(t, dateKey(start), t.minutes, new Date(), undefined, t.doctorId);
  return day.free.includes(timeKey(start));
}

/** Mueve la cita solo si la hora sigue libre. Devuelve el id de la cita nueva, o null si hay choque. */
export async function moveByPatient(query: Query, t: Target, start: Date): Promise<string | null> {
  const user = actor(t);
  try {
    await assertFree(query, user, start, new Date(start.getTime() + t.minutes * 60_000), "", t.doctorId);
  } catch (error) {
    if (error instanceof UserError) return null;
    throw error;
  }
  const slot = { date: dateKey(start), time: timeKey(start), minutes: t.minutes, reason: t.reason };
  const id = await rescheduleIn(query, user, t.appointmentId, slot);
  await skipQueued(query, t.appointmentId);
  await query("update wa_inbound set reviewed_at=now() where appointment_id=$1 and action in ('reprog_review','cancelled_wa') and reviewed_at is null", [t.appointmentId]);
  await audit(query, user, "cita_estado", "appointment", t.appointmentId, "Reprogramada por el paciente (WhatsApp)");
  return id;
}

const text = (to: string, body: string): SessionPayload => ({ messaging_product: "whatsapp", to, type: "text", text: { body } });

/** Saludo con nombre, apellido y documento enmascarado del paciente de la cita. */
async function patientGreeting(appointmentId: string): Promise<string> {
  const [p] = await sql<{ full_name: string; id_type: string | null; id_number: string | null; phone: string | null; guardian_name: string | null; guardian_phone: string | null }>(
    "select p.full_name, p.id_type, p.id_number, p.phone, p.guardian_name, p.guardian_phone from appointments a join patients p on p.id = a.patient_id where a.id=$1",
    [appointmentId],
  );
  if (!p) return greeting("");
  const doc = maskDocument(p.id_number, p.id_type);
  if (p.phone || !p.guardian_phone) return greeting(p.full_name, new Date(), doc);
  return `${greeting(p.guardian_name ?? "")}\nPaciente: *${p.full_name.trim()}*${doc ? ` (${doc})` : ""}`;
}

async function buildReply(reply: Reply): Promise<SessionPayload | null> {
  if (reply.kind === "moved") {
    const [clinic] = await sql<{ name: string }>("select name from clinics where id=$1", [reply.clinicId]);
    return text(
      reply.to,
      `${await patientGreeting(reply.appointmentId)}\n\n✅ Su cita quedó para el *${formatDay(dateKey(reply.start))}* a las *${formatTime(reply.start)}*\n\n¡Le esperamos!\nSaludos cordiales,\n*${clinic.name}*`,
    );
  }
  const t = await findTarget(sql, reply.to, reply.outboundId);
  if (!t?.movable) return null;
  const [{ status }] = await sql<{ status: string }>("select status from appointments where id=$1", [t.appointmentId]);
  const cancelled = status === "Cancelada";
  const note = cancelled ? "Su cita quedó cancelada. " : "";
  const hello = await patientGreeting(t.appointmentId);
  const slots = await freeSlots(t, t.minutes, 8, new Date(), t.doctorId);
  if (!slots.length) return text(reply.to, `${hello}\n\n${note}No encontramos horas disponibles. El consultorio se comunicará con usted para reprogramar.`);
  return {
    messaging_product: "whatsapp",
    to: reply.to,
    type: "interactive",
    interactive: {
      type: "list",
      body: {
        text: `${hello}\n\n` + (reply.taken
          ? "Esa hora ya no está disponible. Por favor, elija otra."
          : cancelled
            ? `${note}Si desea reprogramar, elija una hora disponible.`
            : "Elija la nueva hora. Su cita actual no cambia hasta que usted elija."),
      },
      action: {
        button: "Ver horas libres",
        sections: [
          {
            rows: slots.map((s) => ({
              id: `h:${reply.outboundId}:${s.start.getTime() / 1000}`,
              title: `${s.date.slice(8)}/${s.date.slice(5, 7)} ${formatTime(s.start)}`.slice(0, 24),
              description: formatDay(s.date).slice(0, 72),
            })),
          },
        ],
      },
    },
  };
}

/** Responde al paciente. Nunca rompe el webhook: el cambio de agenda ya quedó guardado. */
export async function sendReply(reply: Reply): Promise<void> {
  if (!canReply(reply.to)) return;
  try {
    const payload = await buildReply(reply);
    if (payload) await sendTemplate(payload);
  } catch {
    // Ignorado a propósito: recepción ve el mensaje en el WhatsApp del consultorio.
  }
}
