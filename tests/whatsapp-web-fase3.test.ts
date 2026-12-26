/** Fase 3 contra el SQL real (PGlite): 2 → horarios → elegir mueve la cita, sin doble reserva. */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { type Deps, resetFailures, runCycle } from "../wa-worker/src/dispatcher";
import { handleInbound } from "../wa-worker/src/inbound";
import { PgStore } from "../wa-worker/src/store";
import { FakeSender } from "../wa-worker/tests/fakes";

const HOUR = 3_600_000;
let admin: User; let clinicA = ""; const clinicB = "cli_b_f3";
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
  await setupClinic("Consultorio A", "J-1", { fullName: "Dra A", username: "dra-f3", password: "clave-de-prueba-1" });
  admin = (await userBySession(await login("dra-f3", "clave-de-prueba-1")))!;
  clinicA = admin.clinicId;
  await sql("insert into clinics (id, name) values ($1,'Consultorio B')", [clinicB]);
  await sql("insert into users (id, clinic_id, username, full_name, password_hash, role) values ('u_f3b',$1,'u_f3b','Dr B','x','admin')", [clinicB]);
}, 60_000);
afterAll(async () => { await closeDb(); });
beforeEach(async () => {
  for (const t of ["wa_dispatch_log", "wa_outbound", "wa_inbound", "wa_optout", "appointments", "patients", "wa_sessions"]) await sql(`delete from ${t}`);
  resetFailures();
});

const userOf = (clinic: string) => (clinic === clinicA ? admin.id : "u_f3b");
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
const send = async (clinic = clinicA) => {
  const sender = new FakeSender(); sender.connected.add(clinic);
  const deps: Deps = { store, sender, now: () => new Date(), sleep: async () => {}, random: () => 0.5, log: () => {} };
  return { r: await runCycle(clinic, deps), sender };
};


type Offer = { status: string; context: string; slots: { idx: number; starts_at: string; ends_at: string }[]; expires_at: Date };
const offers = () => sql<Offer>("select status, context, slots, expires_at from wa_reschedule_offers order by created_at");
const cita = async (id: string) => {
  const [r] = await sql<{ status: string; starts_at: Date; ends_at: Date }>("select status, starts_at, ends_at from appointments where id=$1", [id]);
  return { status: r.status, start: new Date(r.starts_at).toISOString(), end: new Date(r.ends_at).toISOString() };
};
const rows = () => sql<{ intent: string; action: string; needs_review: boolean }>("select intent, action, needs_review from wa_inbound order by received_at");
const lastRow = async () => (await rows()).at(-1)!;
const text = async () => (await send()).sender.sent.map((m) => m.text).join("\n---\n");
/** Recordatorio + «2» + la lista entregada. */
async function offered(o: Parameters<typeof reminded>[0] = {}) {
  const r = await reminded({ hours: 72, ...o });
  await say(r.phone, "2");
  const message = await text();
  return { ...r, message, offer: (await offers()).at(-1)! };
}
async function occupy(start: string, end: string) {
  const patient = randomUUID(); const id = randomUUID();
  await sql("insert into patients (id, clinic_id, full_name, created_by) values ($1,$2,'Otro Ficticio',$3)", [patient, clinicA, admin.id]);
  await sql("insert into appointments (id, clinic_id, patient_id, starts_at, ends_at, status, created_by) values ($1,$2,$3,$4,$5,'Pendiente',$6)", [id, clinicA, patient, start, end, admin.id]);
}

describe("2 → elegir → cita movida", () => {
  it("ofrece horarios sin tocar la cita y al elegir la mueve, confirma y acusa recibo", async () => {
    await bridge(clinicA);
    const r = await offered();
    expect(r.message).toContain("*reprogramar* su cita");
    expect(r.message).toContain("*1* ");
    expect(r.offer.slots.length).toBeGreaterThanOrEqual(3);
    expect(await cita(r.a)).toMatchObject({ status: "Pendiente", start: r.start.toISOString() });
    expect(await lastRow()).toMatchObject({ action: "reschedule_offered", needs_review: true });

    const pick = r.offer.slots[1];
    await say(r.phone, "opción 2");
    expect(await cita(r.a)).toEqual({ status: "Confirmada", start: pick.starts_at, end: pick.ends_at });
    expect((await offers())[0].status).toBe("completed");
    expect((await rows()).every((x) => !x.needs_review)).toBe(true);
    expect(await lastRow()).toMatchObject({ intent: "reschedule_pick", action: "moved_wa" });
    expect(await text()).toContain("ha quedado *reprogramada*");
  });
  it("respeta la duración real de la cita", async () => {
    await bridge(clinicA);
    const r = await reminded({ hours: 72 });
    await sql("update appointments set ends_at = starts_at + interval '60 minutes' where id=$1", [r.a]);
    await say(r.phone, "reprogramar");
    const [o] = await offers();
    for (const s of o.slots) expect(Date.parse(s.ends_at) - Date.parse(s.starts_at)).toBe(HOUR);
  });
  it("no reserva dos veces: si se ocupó, ofrece otros", async () => {
    await bridge(clinicA);
    const r = await offered();
    const taken = r.offer.slots[0];
    await occupy(taken.starts_at, taken.ends_at);
    await say(r.phone, "1");
    expect(await cita(r.a)).toMatchObject({ status: "Pendiente", start: r.start.toISOString() });
    const [o] = await offers();
    expect(o).toMatchObject({ status: "open", context: "taken" });
    expect(o.slots.map((s) => s.starts_at)).not.toContain(taken.starts_at);
    expect(await text()).toContain("acaba de ocuparse");
    await say(r.phone, "1");
    expect((await cita(r.a)).start).toBe(o.slots[0].starts_at);
  });
  it("«sábado» cambia la lista y confirma la fecha exacta, aunque se repita", async () => {
    await bridge(clinicA);
    const r = await offered();
    for (let i = 0; i < 2; i++) {
      await say(r.phone, "sábado");
      expect(await text()).toMatch(/\*sábado, \d\d\/\d\d\*/);
    }
    expect(await offers()).toHaveLength(1);
    expect((await cita(r.a)).start).toBe(r.start.toISOString());
  });
  it.each(["0", "dejar igual"])("%s mantiene la cita", async (answer) => {
    await bridge(clinicA);
    const r = await offered();
    await say(r.phone, answer);
    expect(await cita(r.a)).toMatchObject({ status: "Pendiente", start: r.start.toISOString() });
    expect((await offers())[0].status).toBe("kept");
    expect(await text()).toContain("sin cambios");
    await say(r.phone, "1"); // sin oferta abierta, «1» vuelve a confirmar
    expect((await cita(r.a)).status).toBe("Confirmada");
  });
});

describe("con oferta abierta", () => {
  it("«3» elige el tercer horario: no pregunta ni cancela", async () => {
    await bridge(clinicA);
    const r = await offered();
    await say(r.phone, "3");
    expect(await cita(r.a)).toMatchObject({ status: "Confirmada", start: r.offer.slots[2].starts_at });
  });
  it.each(["si", "no", "¿tiene estacionamiento?", "9"])("%s queda para revisión y no daña nada", async (answer) => {
    await bridge(clinicA);
    const r = await offered();
    await say(r.phone, answer);
    expect(await cita(r.a)).toMatchObject({ status: "Pendiente", start: r.start.toISOString() });
    expect((await offers())[0].status).toBe("open");
    expect(await lastRow()).toMatchObject({ action: "offer_unrecognized", needs_review: true });
    expect(await text()).toBe("");
  });
  it("CANCELAR pregunta primero; el 1 cancela y cierra la oferta", async () => {
    await bridge(clinicA);
    const r = await offered();
    await say(r.phone, "CANCELAR");
    expect((await cita(r.a)).status).not.toBe("Cancelada");
    await sql("update wa_outbound set status='sent', sent_at=$1 where kind='ask_cancel' and status='queued'", [new Date().toISOString()]);
    await say(r.phone, "1");
    expect((await cita(r.a)).status).toBe("Cancelada");
    expect((await offers())[0].status).toBe("superseded");
  });
  it("BAJA manda: cierra la oferta", async () => {
    await bridge(clinicA);
    const r = await offered();
    await say(r.phone, "BAJA");
    expect((await offers())[0].status).toBe("superseded");
    await say(r.phone, "1");
    expect((await cita(r.a)).start).toBe(r.start.toISOString());
  });
  it("antes de que salga la lista, un número no actúa", async () => {
    await bridge(clinicA);
    const r = await reminded({ hours: 72 });
    await say(r.phone, "2"); await say(r.phone, "1");
    expect(await cita(r.a)).toMatchObject({ status: "Pendiente", start: r.start.toISOString() });
    expect(await lastRow()).toMatchObject({ action: "offer_unseen", needs_review: true });
  });
  it("vencida: un número no mueve ni confirma", async () => {
    await bridge(clinicA);
    const r = await offered();
    await sql("update wa_reschedule_offers set expires_at = now() - interval '1 minute'");
    await say(r.phone, "1");
    expect(await cita(r.a)).toMatchObject({ status: "Pendiente", start: r.start.toISOString() });
    expect(await lastRow()).toMatchObject({ action: "offer_expired", needs_review: true });
  });
  it("vencida: «2» vuelve a ofrecer horarios", async () => {
    await bridge(clinicA);
    const r = await offered();
    await sql("update wa_reschedule_offers set expires_at = now() - interval '1 minute'");
    await say(r.phone, "2");
    expect((await offers()).map((o) => o.status)).toEqual(["superseded", "open"]);
    expect(await text()).toContain("*reprogramar* su cita");
  });
  it("chat de recepción: se retiene", async () => {
    await bridge(clinicA);
    const r = await offered();
    await store.registerManual(clinicA, "manual-1", r.phone, new Date());
    await say(r.phone, "1");
    expect((await cita(r.a)).start).toBe(r.start.toISOString());
    expect(await lastRow()).toMatchObject({ action: "manual_hold" });
  });
  it("otro «2» con oferta abierta elige la opción 2; «reprogramar» la reemplaza", async () => {
    await bridge(clinicA);
    const r = await offered();
    await say(r.phone, "reprogramar");
    expect((await offers()).map((o) => o.status)).toEqual(["superseded", "open"]);
    await text();
    await say(r.phone, "2");
    expect((await cita(r.a)).status).toBe("Confirmada");
  });
  it("un mensaje repetido no actúa dos veces", async () => {
    await bridge(clinicA);
    const r = await offered();
    await say(r.phone, "1", { id: "rep" });
    expect(await say(r.phone, "1", { id: "rep" })).toMatchObject({ duplicate: true });
  });
});

describe("protecciones", () => {
  it("modo prueba: simula y no mueve la cita", async () => {
    await bridge(clinicA, { dry: true });
    const r = await reminded({ hours: 72, simulated: true });
    await say(r.phone, "2");
    expect((await send()).r.simulated).toBe(1);
    await say(r.phone, "1");
    expect((await send()).r.simulated).toBe(1);
    expect(await cita(r.a)).toMatchObject({ status: "Pendiente", start: r.start.toISOString() });
    expect((await rows()).map((x) => x.action)).toEqual(["sim_reschedule_offered", "sim_moved_wa"]);
    expect((await sql<{ mode: string }>("select distinct mode from wa_dispatch_log")).map((x) => x.mode)).toEqual(["dry_run"]);
  });
  it("teléfono compartido por dos pacientes: a revisión, sin oferta", async () => {
    await bridge(clinicA);
    const a = await reminded({ hours: 72 });
    await reminded({ hours: 96, phone: a.phone });
    await say(a.phone, "2");
    expect(await offers()).toEqual([]);
    expect(await lastRow()).toMatchObject({ action: "reprog_review", needs_review: true });
  });
  it("la migración 032 se puede repetir", async () => {
    const migration = readFileSync("migrations/032_wa_web_reprogramacion.sql", "utf8");
    for (const statement of migration.replace(/--.*$/gm, "").split(";").filter((s) => s.trim())) await sql(statement);
  });
});
