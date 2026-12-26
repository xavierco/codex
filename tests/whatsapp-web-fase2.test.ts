/** Fase 2 contra el SQL real (PGlite): SI confirma, CANCELAR libera la hora, un «no» pregunta antes, y todo lo dudoso no toca nada. */
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import { assertFree } from "@/lib/appointments";
import type { User } from "@/lib/core";
import { closeDb, sql, transaction } from "@/lib/db";
import { type Deps, resetFailures, runCycle } from "../wa-worker/src/dispatcher";
import { handleInbound } from "../wa-worker/src/inbound";
import { isWorkerMessageId, newMessageId } from "../wa-worker/src/message-id";
import { SessionManager } from "../wa-worker/src/sessions";
import { PgStore } from "../wa-worker/src/store";
import { FakeSender } from "../wa-worker/tests/fakes";

const HOUR = 3_600_000;
let admin: User; let clinicA = ""; const clinicB = "cli_b_f2";
let seq = 0; let msg = 0;

// Una conexión: las transacciones se turnan, como con el candado de agenda en PostgreSQL.
let queue: Promise<unknown> = Promise.resolve();
const query = async (t: string, p: unknown[] = []) => ({ rows: await sql(t, p) });
const pool = {
  query,
  connect: async () => {
    const turn = queue; let done!: () => void;
    queue = new Promise<void>((r) => (done = r));
    await turn;
    return { query, release: () => done() };
  },
};
const store = new PgStore(pool as never);

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE; delete process.env.DATABASE_URL;
  await setupClinic("Consultorio A", "J-1", { fullName: "Dra A", username: "dra-f2", password: "clave-de-prueba-1" });
  admin = (await userBySession(await login("dra-f2", "clave-de-prueba-1")))!;
  clinicA = admin.clinicId;
  await sql("insert into clinics (id, name) values ($1,'Consultorio B')", [clinicB]);
  await sql("insert into users (id, clinic_id, username, full_name, password_hash, role) values ('u_f2b',$1,'u_f2b','Dr B','x','admin')", [clinicB]);
}, 60_000);
afterAll(async () => { await closeDb(); });
beforeEach(async () => {
  for (const t of ["wa_dispatch_log", "wa_outbound", "wa_inbound", "wa_optout", "appointments", "patients", "wa_sessions"]) await sql(`delete from ${t}`);
  resetFailures();
});

const userOf = (clinic: string) => (clinic === clinicA ? admin.id : "u_f2b");
const bridge = (clinic: string, o: { dry?: boolean; enabled?: boolean } = {}) =>
  sql("insert into wa_sessions (clinic_id, state, enabled, dry_run, window_start_hour, window_end_hour) values ($1,'connected',$2,$3,0,24)", [clinic, o.enabled ?? true, o.dry ?? false]);

type Opts = { clinic?: string; phone?: string; status?: string; hours?: number; ago?: number; simulated?: boolean; kind?: "r24" | "r2"; rowStatus?: string; patientId?: string };
/** Paciente, cita y recordatorio ya enviado (o simulado) hace `ago` horas. */
async function reminded(o: Opts = {}) {
  const clinic = o.clinic ?? clinicA;
  const phone = o.phone ?? `58414${String(++seq).padStart(7, "0")}`;
  const patientId = o.patientId ?? randomUUID();
  if (!o.patientId) await sql(
    "insert into patients (id, clinic_id, full_name, id_number, phone, whatsapp_opt_in, created_by) values ($1,$2,'Ana Prueba',$3,$4,true,$5)",
    [patientId, clinic, patientId.slice(0, 12), `+${phone}`, userOf(clinic)],
  );
  const a = randomUUID(); const start = new Date(Date.now() + (o.hours ?? 24) * HOUR);
  await sql("insert into appointments (id, clinic_id, patient_id, starts_at, ends_at, status, created_by) values ($1,$2,$3,$4,$5,$6,$7)",
    [a, clinic, patientId, start.toISOString(), new Date(start.getTime() + HOUR / 2).toISOString(), o.status ?? "Pendiente", userOf(clinic)]);
  const out = randomUUID(); const at = new Date(Date.now() - (o.ago ?? 1) * HOUR).toISOString();
  await sql(
    `insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, transport, status, error_code, sent_at)
     values ($1,$2,$3,$4,$5,$6,$7,'x','baileys',$8,$9,$10)`,
    [out, clinic, a, patientId, o.kind ?? "r24", phone, start.toISOString(), o.simulated ? "skipped" : (o.rowStatus ?? "sent"), o.simulated ? "dry_run" : null, o.simulated || o.rowStatus ? null : at],
  );
  if (o.simulated) await sql("insert into wa_dispatch_log (id, clinic_id, outbound_id, mode, outcome, created_at) values ($1,$2,$3,'dry_run','simulated',$4)", [randomUUID(), clinic, out, at]);
  return { a, phone, patientId, out, start };
}
const say = (phone: string, text: string, o: { clinic?: string; id?: string; at?: Date } = {}) =>
  handleInbound(store, o.clinic ?? clinicA, { id: o.id ?? `m${++msg}`, phone, text, at: o.at });
/** La pregunta «¿confirma que desea cancelar?» ya le llegó al paciente. */
const delivered = () => sql("update wa_outbound set status='sent', sent_at=$1 where kind='ask_cancel' and status='queued'", [new Date().toISOString()]);
/** Cancelación en dos pasos: pide cancelar, recibe la pregunta y contesta 1. */
async function cancelar(phone: string, o: { clinic?: string; id?: string } = {}) {
  await say(phone, "cancelar", o);
  await delivered();
  await say(phone, "1", { clinic: o.clinic });
}
const appt = async (id: string) => (await sql<{ status: string; cancel_reason: string | null }>("select status, cancel_reason from appointments where id=$1", [id]))[0];
const acks = () => sql<{ kind: string; status: string; clinic_id: string; appointment_id: string; to_phone: string }>("select kind, status, clinic_id, appointment_id, to_phone from wa_outbound where kind like 'ack%' order by kind");
const audits = (id: string) => sql<{ detail: string }>("select detail from audit_log where entity_id=$1", [id]);
const inbound = () => sql<{ intent: string; action: string; needs_review: boolean; clinic_id: string }>("select intent, action, needs_review, clinic_id from wa_inbound order by received_at");
const send = async (clinic = clinicA) => {
  const sender = new FakeSender(); sender.connected.add(clinic);
  const deps: Deps = { store, sender, now: () => new Date(), sleep: async () => {}, random: () => 0.5, log: () => {} };
  return { r: await runCycle(clinic, deps), sender };
};

describe("SI confirma", () => {
  it.each([["+58", "584141112233"], ["+57", "573001112233"]])("teléfono %s: confirma, audita y envía un solo acuse", async (_n, phone) => {
    await bridge(clinicA);
    const r = await reminded({ phone });
    await say(phone, "Sí, confirmo 👍");
    expect((await appt(r.a)).status).toBe("Confirmada");
    expect(await audits(r.a)).toEqual([{ detail: "Confirmada por el paciente (WhatsApp Web)" }]);
    expect(await inbound()).toEqual([{ intent: "confirm", action: "confirm", needs_review: false, clinic_id: clinicA }]);
    const { sender } = await send();
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]).toMatchObject({ phone });
    expect(sender.sent[0].text).toContain("confirmada");
  });
  it("la base no guarda el texto del paciente", async () => {
    await bridge(clinicA);
    const r = await reminded();
    await say(r.phone, "Buenos días doctora, sí asistiré");
    expect(JSON.stringify(await sql("select * from wa_inbound"))).not.toMatch(/doctora|asistir/i);
  });
  it("el r2 pendiente sigue en cola tras confirmar", async () => {
    await bridge(clinicA);
    const r = await reminded();
    await sql("insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, transport) values ($1,$2,$3,$4,'r2',$5,$6,'x','baileys')", [randomUUID(), clinicA, r.a, r.patientId, r.phone, r.start.toISOString()]);
    await say(r.phone, "si");
    expect((await sql<{ status: string }>("select status from wa_outbound where kind='r2'"))[0].status).toBe("queued");
  });
});

describe("identidad desde la base", () => {
  it.each([["paciente", false], ["representante", true]])("acuse al %s: nombre completo y documento enmascarado", async (_n, guardian) => {
    await bridge(clinicA);
    const r = await reminded();
    await sql("update patients set id_type='V', id_number='99000111' where id=$1", [r.patientId]);
    if (guardian) await sql("update patients set phone=null, guardian_name='Rosa  Prueba', guardian_phone=$2 where id=$1", [r.patientId, `+${r.phone}`]);
    await say(r.phone, "si");
    const [sent] = (await send()).sender.sent;
    expect(sent.text).toContain(guardian ? "¡Gracias por confirmar, *Rosa Prueba*!" : "¡Gracias por confirmar, *Ana Prueba*!");
    expect(sent.text).toContain("\n🪪 Doc. V-****0111\n");
    if (guardian) expect(sent.text).toContain("La cita de *Ana Prueba* ha quedado *confirmada*");
    expect(sent.text).not.toContain("99000111");
  });
});

describe("CANCELAR cancela", () => {
  it.each([["Pendiente"], ["Confirmada"]])("cita %s: cancela, libera la hora, frena recordatorios y avisa una vez", async (status) => {
    await bridge(clinicA);
    const r = await reminded({ status });
    await sql("insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, transport) values ($1,$2,$3,$4,'r2',$5,$6,'x','baileys')", [randomUUID(), clinicA, r.a, r.patientId, r.phone, r.start.toISOString()]);
    const free = () => transaction((q) => assertFree(q, admin, r.start, new Date(r.start.getTime() + HOUR / 2)));
    await expect(free()).rejects.toThrow(/Choca/);
    await say(r.phone, "Cancelar la cita");
    expect((await appt(r.a)).status).toBe(status);
    await delivered();
    await say(r.phone, "1");
    expect(await appt(r.a)).toEqual({ status: "Cancelada", cancel_reason: "Cancelada por el paciente (WhatsApp Web)" });
    await expect(free()).resolves.toBeUndefined();
    expect((await sql<{ status: string }>("select status from wa_outbound where kind='r2'"))[0].status).toBe("skipped");
    expect((await inbound()).map((i) => i.action)).toEqual(["ask_cancel", "cancelled_wa"]);
    const { sender } = await send();
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0].text).toContain("quedó *cancelada*");
    expect(sender.sent[0].text).not.toMatch(/agendar|reprogramar|nueva fecha|escríbanos/i);
  });
});

describe("no muta", () => {
  it.each(["no confirmo", "no quiero reprogramar", "¿a qué hora era?", "gracias, ¿me pueden cambiar el doctor"])("%j queda para revisión, sin respuesta automática", async (text) => {
    await bridge(clinicA);
    const r = await reminded();
    await say(r.phone, text);
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect(await acks()).toEqual([]);
    expect((await inbound())[0]).toMatchObject({ needs_review: true });
  });
  it.each([
    ["sin recordatorio", null],
    ["recordatorio de hace más de 72 h", { ago: 73 }],
    ["recordatorio solo en cola", { rowStatus: "queued" }],
    ["simulado cuando ya está en vivo", { simulated: true }],
  ])("%s", async (_n, o) => {
    await bridge(clinicA);
    const r = await reminded(o ?? {});
    const phone = o ? r.phone : "584249999999";
    await say(phone, "cancelar"); await say(phone, "si");
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect(await acks()).toEqual([]);
    expect(await inbound()).toEqual([]);
  });
  it("a las 71 h todavía cuenta", async () => {
    await bridge(clinicA);
    const r = await reminded({ ago: 71, hours: 2 });
    await say(r.phone, "si");
    expect((await appt(r.a)).status).toBe("Confirmada");
  });
  it("un mensaje escrito ANTES del recordatorio (llegó atrasado) no lo responde", async () => {
    await bridge(clinicA);
    const r = await reminded();
    await say(r.phone, "cancelar", { at: new Date(Date.now() - 5 * HOUR) });
    expect((await appt(r.a)).status).toBe("Pendiente");
  });
  it("automatización apagada: se anota para revisión como antes", async () => {
    await bridge(clinicA, { enabled: false });
    const r = await reminded();
    await say(r.phone, "cancelar");
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect((await inbound())[0]).toMatchObject({ action: "no_review", needs_review: true });
    expect(await acks()).toEqual([]);
  });
  it.each(["Cancelada", "Atendida", "Reprogramada", "No asistió", "En sala"])("una cita «%s» no se resucita ni se toca", async (status) => {
    await bridge(clinicA);
    const r = await reminded({ status });
    await say(r.phone, "si"); await say(r.phone, "cancelar");
    expect((await appt(r.a)).status).toBe(status);
    expect(await acks()).toEqual([]);
    expect(await audits(r.a)).toEqual([]);
  });
  it("cita que ya empezó: no cambia y queda para una persona", async () => {
    await bridge(clinicA);
    const r = await reminded({ hours: -1, ago: 3 });
    await say(r.phone, "cancelar");
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect((await inbound())[0]).toMatchObject({ action: "no_review", needs_review: true });
  });
  it("cita movida de hora después del recordatorio: no cambia", async () => {
    await bridge(clinicA);
    const r = await reminded();
    await sql("update appointments set starts_at=starts_at + interval '1 day', ends_at=ends_at + interval '1 day' where id=$1", [r.a]);
    await say(r.phone, "cancelar");
    expect((await appt(r.a)).status).toBe("Pendiente");
  });
  it("representante con dos pacientes citados: no adivina", async () => {
    await bridge(clinicA);
    const one = await reminded({ ago: 2 }); const two = await reminded({ phone: one.phone, ago: 1 });
    await say(one.phone, "cancelar");
    expect((await appt(one.a)).status).toBe("Pendiente");
    expect((await appt(two.a)).status).toBe("Pendiente");
    expect((await inbound())[0]).toMatchObject({ action: "no_review", needs_review: true });
  });
  it("mismo paciente con dos citas: responde al ÚLTIMO recordatorio", async () => {
    await bridge(clinicA);
    const old = await reminded({ ago: 20, hours: 48 });
    const last = await reminded({ phone: old.phone, patientId: old.patientId, ago: 1, kind: "r2", hours: 2 });
    await cancelar(old.phone);
    expect((await appt(old.a)).status).toBe("Pendiente");
    expect((await appt(last.a)).status).toBe("Cancelada");
  });
});

describe("idempotencia", () => {
  it("el mismo mensaje dos veces (incluso a la vez) actúa una sola vez", async () => {
    await bridge(clinicA);
    const r = await reminded();
    const got = await Promise.all([say(r.phone, "si", { id: "dup" }), say(r.phone, "si", { id: "dup" })]);
    expect(got.map((g) => g.duplicate).sort()).toEqual([false, true]);
    expect(await audits(r.a)).toHaveLength(1);
    expect(await acks()).toHaveLength(1);
    expect(await inbound()).toHaveLength(1);
  });
  it("SI repetido no repite acuse, ni después de enviado", async () => {
    await bridge(clinicA);
    const r = await reminded();
    await say(r.phone, "si"); await send();
    await say(r.phone, "confirmo"); await say(r.phone, "ok");
    expect(await audits(r.a)).toHaveLength(1);
    expect(await acks()).toHaveLength(1);
    expect((await send()).sender.sent).toHaveLength(0);
  });
  it("SI y luego CANCELAR cancela; después nada la resucita", async () => {
    await bridge(clinicA);
    const r = await reminded();
    await say(r.phone, "si"); await cancelar(r.phone); await say(r.phone, "cancelar"); await say(r.phone, "si");
    expect((await appt(r.a)).status).toBe("Cancelada");
    expect((await acks()).map((a) => [a.kind, a.status])).toEqual([["ack_cancel", "queued"], ["ack_confirm", "skipped"]]);
    expect(await audits(r.a)).toHaveLength(2);
  });
});

describe("reglas de envío de los acuses", () => {
  it("fuera de la ventana horaria el acuse espera en cola", async () => {
    await bridge(clinicA);
    const r = await reminded();
    await say(r.phone, "si");
    const hour = new Date(Date.now() - 4 * HOUR).getUTCHours();
    const [from, to] = hour === 0 ? [1, 2] : [0, hour];
    await sql("update wa_sessions set window_start_hour=$1, window_end_hour=$2", [from, to]);
    expect((await send()).sender.sent).toHaveLength(0);
    expect((await acks())[0].status).toBe("queued");
  });
  it("con BAJA no hay acuse; la BAJA manda sobre el «no»", async () => {
    await bridge(clinicA);
    const r = await reminded();
    await say(r.phone, "no, BAJA");
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect((await inbound())[0]).toMatchObject({ intent: "optout" });
    await say(r.phone, "cancelar"); // con BAJA no se le puede preguntar: lo ve una persona
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect((await inbound()).at(-1)).toMatchObject({ action: "no_review", needs_review: true });
    expect(await acks()).toEqual([]);
  });
});

describe("aislamiento entre consultorios", () => {
  it("el mismo teléfono en A y B: la respuesta al número de A no toca B", async () => {
    await bridge(clinicA); await bridge(clinicB);
    const a = await reminded({ phone: "584145556677" }); const b = await reminded({ clinic: clinicB, phone: "584145556677" });
    await cancelar(a.phone, { id: "same" });
    expect((await appt(a.a)).status).toBe("Cancelada");
    expect((await appt(b.a)).status).toBe("Pendiente");
    expect((await acks()).map((x) => x.clinic_id)).toEqual([clinicA]);
    expect((await send(clinicB)).sender.sent).toHaveLength(0);
    await say(b.phone, "si", { clinic: clinicB, id: "same" });
    expect((await appt(b.a)).status).toBe("Confirmada");
  });
  it("un consultorio sin recordatorio a ese teléfono no hace nada", async () => {
    await bridge(clinicA); await bridge(clinicB);
    const a = await reminded();
    await say(a.phone, "cancelar", { clinic: clinicB });
    expect((await appt(a.a)).status).toBe("Pendiente");
    expect(await inbound()).toEqual([]);
  });
});

describe("desde el socket de WhatsApp", () => {
  it("un mensaje atrasado usa la hora en que se escribió", async () => {
    await bridge(clinicA);
    const r = await reminded();
    const handlers: Record<string, (d: unknown) => void> = {};
    const sock = { ev: { on: (e: string, cb: (d: unknown) => void) => { handlers[e] = cb; } }, sendMessage: async () => undefined, logout: async () => {}, end: () => {} };
    const mgr = new SessionManager({ store, root: mkdtempSync(path.join(tmpdir(), "wa-f2-")), log: () => {}, factory: async () => ({ sock, saveCreds: async () => {}, paired: () => true }) });
    await mgr.start(clinicA);
    const upsert = async (id: string, secondsAgo: number) => {
      handlers["messages.upsert"]({ type: "append", messages: [{ key: { id, remoteJid: `${r.phone}@s.whatsapp.net`, fromMe: false }, messageTimestamp: Math.floor(Date.now() / 1000) - secondsAgo, message: { conversation: "cancelar" } }] });
      await new Promise((done) => setTimeout(done, 150));
    };
    await upsert("viejo", 5 * 3600);
    expect((await appt(r.a)).status).toBe("Pendiente");
    await upsert("nuevo", 0);
    expect((await appt(r.a)).status).toBe("Pendiente");
    await delivered();
    await upsert("segundo", 0);
    expect((await appt(r.a)).status).toBe("Cancelada");
    await mgr.shutdown();
  });
});

const outbound = (kind: string) => sql<{ status: string; appointment_id: string; clinic_id: string }>("select status, appointment_id, clinic_id from wa_outbound where kind=$1", [kind]);
const PHONES = [["+58", "584141112233"], ["+57", "573001112233"]];
const manual = (phone: string, o: { clinic?: string; id?: string; at?: Date } = {}) =>
  store.registerManual(o.clinic ?? clinicA, o.id ?? `3A${++msg}`, phone, o.at ?? new Date());
const queuedR2 = (r: { a: string; patientId: string; phone: string; start: Date }) =>
  sql("insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, transport) values ($1,$2,$3,$4,'r2',$5,$6,'x','baileys')", [randomUUID(), clinicA, r.a, r.patientId, r.phone, r.start.toISOString()]);

describe("cancelación en dos pasos", () => {
  it.each(PHONES)("teléfono %s: el primer «no» pregunta con día y hora; CANCELAR cancela y libera la hora", async (_n, phone) => {
    await bridge(clinicA);
    const r = await reminded({ phone });
    await queuedR2(r);
    await say(phone, "no");
    expect(await appt(r.a)).toEqual({ status: "Pendiente", cancel_reason: null });
    expect(await audits(r.a)).toEqual([]);
    expect(await outbound("r2")).toMatchObject([{ status: "queued" }]);
    expect((await inbound())[0]).toMatchObject({ action: "ask_cancel", needs_review: true });
    await sql("update wa_outbound set status='skipped' where kind='r2'"); // para mirar solo la pregunta
    const { sender } = await send();
    expect(sender.sent).toHaveLength(1);
    const day = new Intl.DateTimeFormat("es-VE", { timeZone: "America/Caracas", weekday: "long", day: "2-digit", month: "2-digit" }).format(r.start);
    const time = new Intl.DateTimeFormat("es-VE", { timeZone: "America/Caracas", hour: "numeric", minute: "2-digit", hour12: true }).format(r.start).replace(/\s+/g, " ");
    expect(sender.sent[0].text).toMatch(new RegExp(`¿nos confirma que desea \\*cancelar\\* su cita\\?\\n\\n🗓️ \\*${day}\\*\\n🕐 \\*${time.replace(/\./g, "\\.")}\\*`, "i"));
    expect(sender.sent[0].text).toContain("*1* Cancelar\n*2* Mantener mi cita\n*3* Reprogramar");

    await say(phone, "CANCELAR");
    expect((await appt(r.a)).status).toBe("Cancelada");
    await expect(transaction((q) => assertFree(q, admin, r.start, new Date(r.start.getTime() + HOUR / 2)))).resolves.toBeUndefined();
    expect((await inbound()).map((i) => [i.action, i.needs_review])).toEqual([["ask_cancel", false], ["cancelled_wa", true]]);
    expect((await send()).sender.sent[0].text).toContain("quedó *cancelada*");
  });

  it.each(["CANCELAR", "cancelar cita", "quiero cancelar mi cita", "Sí, cancelar", "si cancelar la cita"])("%j desde el inicio pregunta: nunca de golpe", async (text) => {
    await bridge(clinicA);
    const r = await reminded();
    await say(r.phone, text);
    await say(r.phone, text); // insistir antes de que la pregunta salga tampoco cancela
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect(await outbound("ask_cancel")).toMatchObject([{ status: "queued" }]);
    await delivered();
    await say(r.phone, "1");
    expect((await appt(r.a)).status).toBe("Cancelada");
  });

  it.each(["no puedo ir", "3", "cancelo", "no voy"])("%j no es explícito: pregunta", async (text) => {
    await bridge(clinicA);
    const r = await reminded();
    await say(r.phone, text);
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect(await outbound("ask_cancel")).toHaveLength(1);
  });

  it.each(["no", "no cancelar", "No, no cancelen la cita"])("tras la pregunta, %j mantiene la cita y cierra la pregunta", async (text) => {
    await bridge(clinicA);
    const r = await reminded();
    await say(r.phone, "no"); await say(r.phone, text);
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect((await inbound())[1]).toMatchObject({ action: "kept_wa", needs_review: true });
    expect(await outbound("ask_cancel")).toMatchObject([{ status: "skipped" }]);
    await say(r.phone, "si"); // cerrada la pregunta, «sí» vuelve a confirmar
    expect((await appt(r.a)).status).toBe("Confirmada");
  });

  it.each(["si", "ok", "listo", "¿por qué?", "gracias", "no puedo", "3"])("tras la pregunta, %j ni cancela ni confirma", async (text) => {
    await bridge(clinicA);
    const r = await reminded();
    await say(r.phone, "no"); await say(r.phone, text);
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect(await acks()).toEqual([]);
    expect(await outbound("ask_cancel")).toHaveLength(1);
  });

  it("tras la pregunta, una confirmación inequívoca sí confirma", async () => {
    await bridge(clinicA);
    const r = await reminded();
    await say(r.phone, "no"); await say(r.phone, "sí voy a ir");
    expect((await appt(r.a)).status).toBe("Confirmada");
    expect(await outbound("ask_cancel")).toMatchObject([{ status: "skipped" }]);
  });

  it("duplicados: ni dos preguntas, ni dos cancelaciones, ni dos acuses", async () => {
    await bridge(clinicA);
    const r = await reminded();
    await Promise.all([say(r.phone, "no", { id: "n" }), say(r.phone, "no", { id: "n" })]);
    expect(await inbound()).toHaveLength(1);
    expect(await outbound("ask_cancel")).toHaveLength(1);
    await send();
    await say(r.phone, "no", { id: "n" });
    expect((await send()).sender.sent).toHaveLength(0);
    await Promise.all([say(r.phone, "cancelar", { id: "c" }), say(r.phone, "cancelar", { id: "c" })]);
    await say(r.phone, "cancelar");
    expect(await audits(r.a)).toHaveLength(1);
    expect(await outbound("ack_cancel")).toHaveLength(1);
  });

  it("una sola pregunta por cita y horario: un «no» posterior queda para revisión", async () => {
    await bridge(clinicA);
    const r = await reminded();
    await say(r.phone, "no"); await say(r.phone, "no"); await say(r.phone, "no");
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect(await outbound("ask_cancel")).toHaveLength(1);
    expect((await inbound())[2]).toMatchObject({ action: "no_review", needs_review: true });
  });

  it("la pregunta caduca a las 24 h: después un «sí» confirma como siempre", async () => {
    await bridge(clinicA);
    const r = await reminded({ ago: 30, hours: 48 });
    await say(r.phone, "no");
    await sql("update wa_inbound set received_at = now() - interval '25 hours'");
    await say(r.phone, "si");
    expect((await appt(r.a)).status).toBe("Confirmada");
  });

  it("un recordatorio nuevo después de la pregunta la deja atrás", async () => {
    await bridge(clinicA);
    const r = await reminded({ ago: 5 });
    await say(r.phone, "no");
    await sql("update wa_inbound set received_at = now() - interval '2 hours'");
    await queuedR2(r);
    await sql("update wa_outbound set status='sent', sent_at=now() - interval '1 hour' where kind='r2'");
    await say(r.phone, "si");
    expect((await appt(r.a)).status).toBe("Confirmada");
  });

  it.each([
    ["la cita se movió", "update appointments set starts_at=starts_at + interval '1 day', ends_at=ends_at + interval '1 day'"],
    ["la cita se anuló en el panel", "update appointments set status='Cancelada'"],
    ["pasó el tiempo límite", "update wa_outbound set created_at = now() - interval '25 hours' where kind='ask_cancel'"],
  ])("la pregunta en cola no sale si %s", async (_n, change) => {
    await bridge(clinicA);
    const r = await reminded();
    await say(r.phone, "no");
    await sql(change);
    expect((await send()).sender.sent).toHaveLength(0);
  });

  it("pregunta abierta por una cita y recordatorio de otra: CANCELAR no adivina", async () => {
    await bridge(clinicA);
    const one = await reminded({ ago: 3, hours: 24 });
    await say(one.phone, "no");
    await sql("update wa_inbound set received_at = now() - interval '2 hours'");
    const two = await reminded({ phone: one.phone, patientId: one.patientId, ago: 1, hours: 26 });
    await say(one.phone, "cancelar");
    expect((await appt(one.a)).status).toBe("Pendiente");
    expect((await appt(two.a)).status).toBe("Pendiente");
    expect((await inbound())[1]).toMatchObject({ action: "no_review", needs_review: true });
  });

  it("sin poder preguntar (BAJA) no se cancela: queda para revisión", async () => {
    await bridge(clinicA);
    const r = await reminded();
    await say(r.phone, "BAJA"); await say(r.phone, "no");
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect(await outbound("ask_cancel")).toEqual([]);
    expect((await inbound())[1]).toMatchObject({ action: "no_review", needs_review: true });
  });
});

describe("menú 1/2/3 tras «¿confirma que desea cancelar?»", () => {
  /** Recordatorio, «no» y la pregunta ya enviada: lo último que el paciente vio. */
  async function asked(o: Opts = {}) {
    await bridge(clinicA);
    const r = await reminded(o);
    await say(r.phone, "no");
    expect((await send()).sender.sent).toHaveLength(1);
    return r;
  }
  const texts = async () => (await send()).sender.sent.map((s) => s.text);

  it.each(["1", "1️⃣", "opción 1", "CANCELAR"])("%j cancela, avisa sin ofrecer reagendar y libera la hora", async (text) => {
    const r = await asked();
    await say(r.phone, text);
    expect((await appt(r.a)).status).toBe("Cancelada");
    expect(await audits(r.a)).toHaveLength(1);
    const [sent, ...rest] = await texts();
    expect(rest).toEqual([]);
    expect(sent).toContain("quedó *cancelada*");
    expect(sent).not.toMatch(/agendar|reprogramar|nueva fecha|escríbanos/i);
  });

  it.each(["2", "no", "mantener mi cita"])("%j mantiene la cita y lo confirma", async (text) => {
    const r = await asked();
    await say(r.phone, text);
    expect(await appt(r.a)).toEqual({ status: "Pendiente", cancel_reason: null });
    expect((await inbound())[1]).toMatchObject({ action: "kept_wa" });
    const [sent] = await texts();
    expect(sent).toContain("sin cambios");
    expect(await sql("select 1 from wa_reschedule_offers")).toEqual([]);
  });

  it.each(["3", "reprogramar"])("%j no cancela: ofrece horarios reales", async (text) => {
    const r = await asked();
    await say(r.phone, text);
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect((await inbound())[1]).toMatchObject({ action: "reschedule_offered" });
    expect(await sql("select status from wa_reschedule_offers")).toEqual([{ status: "open" }]);
    const [sent] = await texts();
    expect(sent).toContain("horarios disponibles");
    expect(await outbound("ack_cancel")).toEqual([]);
    await say(r.phone, "1"); // ahora «1» elige el primer horario
    expect((await appt(r.a)).status).toBe("Confirmada");
  });

  it("con la pregunta vencida, «1» ni cancela ni confirma", async () => {
    const r = await asked({ ago: 30, hours: 48 });
    await sql("update wa_inbound set received_at = now() - interval '25 hours'");
    await say(r.phone, "1");
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect((await inbound())[1]).toMatchObject({ action: "no_review", needs_review: true });
  });

  it("si recepción escribió después de la pregunta, «1» no cancela", async () => {
    const r = await asked();
    await manual(r.phone);
    await say(r.phone, "1");
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect((await inbound()).at(-1)).toMatchObject({ action: "manual_hold" });
  });

  it("si lo último enviado es un recordatorio nuevo, «1» vuelve a confirmar", async () => {
    const r = await asked({ ago: 5 });
    await sql("update wa_inbound set received_at = now() - interval '3 hours'");
    await sql("update wa_outbound set sent_at = now() - interval '2 hours' where kind='ask_cancel'");
    await queuedR2(r);
    await sql("update wa_outbound set status='sent', sent_at=now() - interval '1 hour' where kind='r2'");
    await say(r.phone, "1");
    expect((await appt(r.a)).status).toBe("Confirmada");
  });
});

describe("modo prueba no toca la agenda", () => {
  it.each([
    ["si", "sim_confirm"], ["no", "sim_ask_cancel"], ["CANCELAR", "sim_ask_cancel"], ["sí, cancelar", "sim_ask_cancel"],
  ])("%j solo se anota como %s", async (text, action) => {
    for (const simulated of [true, false]) {
      await bridge(clinicA, { dry: true });
      const r = await reminded({ simulated });
      await queuedR2(r);
      await say(r.phone, text);
      expect(await appt(r.a)).toEqual({ status: "Pendiente", cancel_reason: null });
      expect(await audits(r.a)).toEqual([]);
      expect(await sql("select 1 from wa_outbound where appointment_id=$1 and kind like 'a%'", [r.a])).toEqual([]);
      expect((await sql<{ status: string }>("select status from wa_outbound where appointment_id=$1 and kind='r2'", [r.a]))[0].status).toBe("queued");
      expect((await sql("select action, needs_review from wa_inbound where appointment_id=$1", [r.a]))).toEqual([{ action, needs_review: true }]);
      await sql("delete from wa_sessions");
    }
  });
  it("el flujo de dos pasos se simula entero sin transmitir nada", async () => {
    await bridge(clinicA, { dry: true });
    const r = await reminded({ simulated: true });
    await say(r.phone, "no"); await say(r.phone, "no");
    await say(r.phone, "cancelar");
    expect((await appt(r.a)).status).toBe("Pendiente");
    await say(r.phone, "cancelar"); // la anterior ya se había resuelto: primero preguntó otra vez
    expect((await inbound()).map((i) => i.action)).toEqual(["sim_ask_cancel", "sim_kept_wa", "sim_ask_cancel", "sim_cancelled_wa"]);
    expect((await send()).sender.sent).toHaveLength(0);
  });
  it("una pregunta simulada no cuenta al pasar a envío real", async () => {
    await bridge(clinicA, { dry: true });
    const r = await reminded();
    await say(r.phone, "no");
    await sql("update wa_sessions set dry_run=false");
    await say(r.phone, "no");
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect(await outbound("ask_cancel")).toHaveLength(1);
  });
});

describe("chat manual de recepción", () => {
  it.each(["no", "ok", "si", "listo", "no puedo ir", "3"])("tras escribir recepción, %j no actúa y queda para revisión", async (text) => {
    await bridge(clinicA);
    const r = await reminded();
    await manual(r.phone);
    await say(r.phone, text);
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect(await acks()).toEqual([]);
    expect(await outbound("ask_cancel")).toEqual([]);
    expect((await inbound()).find((i) => i.intent !== "manual")).toMatchObject({ action: "manual_hold", needs_review: true });
  });
  it("CANCELAR explícito se sigue atendiendo en dos pasos, y BAJA sigue activa", async () => {
    await bridge(clinicA);
    const r = await reminded();
    await manual(r.phone);
    await new Promise((done) => setTimeout(done, 5));
    await say(r.phone, "cancelar");
    expect((await appt(r.a)).status).toBe("Pendiente");
    await delivered();
    await say(r.phone, "1"); // la pregunta es posterior al chat manual: el 1 la contesta
    expect((await appt(r.a)).status).toBe("Cancelada");
    await say(r.phone, "BAJA");
    expect(await sql("select phone from wa_optout")).toEqual([{ phone: r.phone }]);
  });
  it("escribir a mano retira la pregunta que aún no salió", async () => {
    await bridge(clinicA);
    const r = await reminded();
    await say(r.phone, "no");
    await manual(r.phone);
    await say(r.phone, "no");
    expect(await outbound("ask_cancel")).toMatchObject([{ status: "skipped" }]);
    expect((await appt(r.a)).status).toBe("Pendiente");
  });
  it("lo escrito ANTES del recordatorio no frena", async () => {
    await bridge(clinicA);
    const r = await reminded();
    await manual(r.phone, { at: new Date(Date.now() - 5 * HOUR) });
    await say(r.phone, "si");
    expect((await appt(r.a)).status).toBe("Confirmada");
  });
  it("los envíos del worker (por la marca del id o por wamid) no cuentan", async () => {
    await bridge(clinicA);
    const r = await reminded();
    await sql("update wa_outbound set wamid='ID-ANTIGUO' where id=$1", [r.out]);
    await manual(r.phone, { id: newMessageId() });
    await manual(r.phone, { id: "ID-ANTIGUO" });
    await say(r.phone, "si");
    expect((await appt(r.a)).status).toBe("Confirmada");
  });
  it("sin recordatorio no se anota nada; y no cruza consultorios", async () => {
    await bridge(clinicA); await bridge(clinicB);
    await manual("584249999999");
    expect(await inbound()).toEqual([]);
    const a = await reminded({ phone: "584145556677" }); const b = await reminded({ clinic: clinicB, phone: "584145556677" });
    await manual(b.phone, { clinic: clinicB });
    await say(a.phone, "si");
    await say(b.phone, "si", { clinic: clinicB });
    expect((await appt(a.a)).status).toBe("Confirmada");
    expect((await appt(b.a)).status).toBe("Pendiente");
  });
});

describe("fromMe desde el socket", () => {
  async function socket() {
    const handlers: Record<string, (d: unknown) => void> = {};
    const sent: string[] = [];
    const upsert = async (...messages: unknown[]) => {
      handlers["messages.upsert"]({ type: "append", messages });
      await new Promise((done) => setTimeout(done, 200));
    };
    const sock = {
      ev: { on: (e: string, cb: (d: unknown) => void) => { handlers[e] = cb; } },
      // Baileys devuelve el eco de lo que él mismo envía.
      sendMessage: async (jid: string, content: { text: string }, o?: { messageId: string }) => {
        sent.push(o!.messageId);
        await upsert({ key: { id: o!.messageId, remoteJid: jid, fromMe: true }, messageTimestamp: Math.floor(Date.now() / 1000), message: { conversation: content.text } });
        return { key: { id: o!.messageId } };
      },
      logout: async () => {}, end: () => {},
      signalRepository: { lidMapping: { getPNForLID: async () => "584141112233:0@s.whatsapp.net" } },
    };
    const mgr = new SessionManager({ store, root: mkdtempSync(path.join(tmpdir(), "wa-f2m-")), log: () => {}, sleep: async () => {}, factory: async () => ({ sock: sock as never, saveCreds: async () => {}, paired: () => true }) });
    await mgr.start(clinicA);
    handlers["connection.update"]({ connection: "open" });
    await new Promise((done) => setTimeout(done, 100));
    return { mgr, upsert, sent };
  }
  const message = (remoteJid: string, fromMe: boolean, body: object, id = `3A${++msg}`, extra: object = {}) =>
    ({ key: { id, remoteJid, fromMe, ...extra }, messageTimestamp: Math.floor(Date.now() / 1000), message: body });

  it("el eco de un envío del worker no es chat manual, y el paciente puede responder", async () => {
    await bridge(clinicA);
    const r = await reminded();
    const { mgr, sent } = await socket();
    await mgr.sendText(clinicA, r.phone, "recordatorio");
    expect(isWorkerMessageId(sent[0])).toBe(true);
    expect(await inbound()).toEqual([]);
    await mgr.shutdown();
  });
  it.each([
    ["+58", "584141112233", (p: string) => [`${p}@s.whatsapp.net`, {}]],
    ["+57", "573001112233", (p: string) => [`${p}@s.whatsapp.net`, {}]],
    ["LID con número alterno", "584141112233", (p: string) => ["99@lid", { remoteJidAlt: `${p}@s.whatsapp.net` }]],
    ["LID sin número alterno", "584141112233", () => ["99@lid", { senderPn: "584240000000@s.whatsapp.net" }]],
  ] as const)("%s: lo escrito a mano (incluso en la misma tanda, después) frena el «no»; el texto no se guarda", async (_n, phone, to) => {
    await bridge(clinicA);
    const r = await reminded({ phone });
    const { mgr, upsert } = await socket();
    const [jid, extra] = to(phone) as [string, object];
    await upsert(
      message(`${phone}@s.whatsapp.net`, false, { conversation: "no" }),
      message(jid, true, { extendedTextMessage: { text: "le escribe la secretaria" } }, undefined, extra),
    );
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect((await inbound()).map((i) => i.action).sort()).toEqual(["manual_chat", "manual_hold"]);
    expect(JSON.stringify(await sql("select * from wa_inbound"))).not.toContain("secretaria");
    await mgr.shutdown();
  });
  it("reacciones, protocolo y grupos propios no cuentan como chat", async () => {
    await bridge(clinicA);
    const r = await reminded();
    const { mgr, upsert } = await socket();
    const jid = `${r.phone}@s.whatsapp.net`;
    await upsert(message(jid, true, { reactionMessage: {} }), message(jid, true, { protocolMessage: {} }), message("1@g.us", true, { conversation: "x" }));
    expect(await inbound()).toEqual([]);
    await mgr.shutdown();
  });
});

describe("cortesía (0 % IA)", () => {
  const thanks = () => sql<{ status: string }>("select status from wa_outbound where kind='ack_thanks'");
  const reviews = async () => (await inbound()).filter((i) => i.needs_review).length;
  const live = async () => { await bridge(clinicA); const r = await reminded(); await say(r.phone, "si"); await send(); return r; };

  it("responde una sola vez y luego calla sin abrir revisión", async () => {
    const r = await live();
    await say(r.phone, "Muchas gracias");
    const { sender } = await send();
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0].text).toMatch(/^¡Con mucho gusto, Ana Prueba! Ha sido un placer atenderle\./);
    for (const t of ["igualmente", "amén", "gracias", "ok gracias"]) await say(r.phone, t);
    expect((await send()).sender.sent).toHaveLength(0);
    expect(await thanks()).toHaveLength(1);
    expect(await reviews()).toBe(0);
    expect((await appt(r.a)).status).toBe("Confirmada");
  });
  it("«ok gracias» tras el recordatorio sigue confirmando", async () => {
    await bridge(clinicA);
    const r = await reminded();
    await say(r.phone, "ok gracias");
    expect((await appt(r.a)).status).toBe("Confirmada");
    expect(await thanks()).toEqual([]);
  });
  it("«gracias» tras el recordatorio: responde y no toca la cita", async () => {
    await bridge(clinicA);
    const r = await reminded();
    await say(r.phone, "mucha gracias");
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect(await thanks()).toHaveLength(1);
    expect(await reviews()).toBe(0);
  });
  it("modo prueba: simula sin transmitir ni mutar, una sola vez", async () => {
    await bridge(clinicA, { dry: true });
    const r = await reminded({ simulated: true });
    await say(r.phone, "feliz tarde");
    const { sender } = await send();
    expect(sender.sent).toHaveLength(0);
    expect(await thanks()).toEqual([{ status: "skipped" }]);
    await say(r.phone, "igualmente");
    expect(await thanks()).toHaveLength(1);
    expect((await appt(r.a)).status).toBe("Pendiente");
    expect(await reviews()).toBe(0);
  });
  it("sin saliente del bot en 24 h no responde", async () => {
    await bridge(clinicA);
    const r = await reminded({ ago: 30 });
    await say(r.phone, "gracias");
    expect(await thanks()).toEqual([]);
    expect(await reviews()).toBe(1);
  });
  it("si recepción escribió a mano, no se mete", async () => {
    const r = await live();
    await store.registerManual(clinicA, "manual-1", r.phone, new Date());
    await say(r.phone, "muchas gracias");
    expect(await thanks()).toEqual([]);
  });
  it("pregunta larga con «gracias» va a revisión", async () => {
    await bridge(clinicA);
    const r = await reminded();
    await say(r.phone, "Muchas gracias, ¿puedo llevar a mi hijo a la consulta?");
    expect(await thanks()).toEqual([]);
    expect(await reviews()).toBe(1);
  });
});
