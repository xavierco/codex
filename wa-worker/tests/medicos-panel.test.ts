/** Horario del panel, varios médicos y lista de espera al cancelar en el panel. Reloj fijo: lunes 04/01/2027, 10:00 en Caracas. */
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { daySlots, instant, withinHours, type Agenda } from "../src/availability.js";
import { type Deps, resetFailures, runCycle } from "../src/dispatcher.js";
import { handleInbound } from "../src/inbound.js";
import { PgStore } from "../src/store.js";
import { FakeSender } from "./fakes.js";

const NOW = new Date("2027-01-04T14:00:00Z");
const TODAY = "2027-01-04";
const db = new PGlite();
const sql = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => (await db.query(text, params)).rows as T[];
let queue: Promise<unknown> = Promise.resolve();
const query = async (t: string, p: unknown[] = []) => ({ rows: await sql(t, p) });
const store = new PgStore({
  query,
  connect: async () => {
    const turn = queue; let done!: () => void;
    queue = new Promise<void>((r) => (done = r));
    await turn;
    return { query, release: () => done() };
  },
} as never);

beforeAll(async () => {
  const dir = new URL("../../migrations/", import.meta.url);
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) await db.exec(readFileSync(new URL(name, dir), "utf8"));
  await db.exec(readFileSync(new URL("033_wa_web_agendamiento.sql", dir), "utf8")); // idempotente
  await sql("insert into clinics (id, name) values ('c1','Consultorio Prueba')");
  await sql("insert into users (id, clinic_id, username, full_name, password_hash, role) values ('u1','c1','u1','Dra A','x','odontologo')");
}, 60_000);
afterAll(() => db.close());
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  for (const t of ["wa_dispatch_log", "wa_outbound", "wa_inbound", "wa_optout", "wa_booking_sessions", "wa_waitlist", "appointments", "doctors", "patients", "wa_sessions"]) await sql(`delete from ${t}`);
  await bridge(false);
  sender = new FakeSender(); // ids únicos dentro de cada prueba
  resetFailures();
});

const bridge = (dry: boolean) => sql(
  `insert into wa_sessions (clinic_id, state, enabled, dry_run, window_start_hour, window_end_hour, max_per_hour, max_per_day) values ('c1','connected',true,$1,0,24,200,1000)
   on conflict (clinic_id) do update set dry_run=$1`, [dry]);
let n = 0;
async function patient(name: string, phone: string, sex: string | null = null, id = `p${++n}`) {
  await sql("insert into patients (id, clinic_id, full_name, id_type, id_number, sex, phone, whatsapp_opt_in, created_by) values ($1,'c1',$2,'V',$3,$4,$5,true,'u1')",
    [id, name, `1000${++n}5678`.slice(-8), sex, `+${phone}`]);
  return id;
}
async function appt(patientId: string, start: number, minutes: number, status = "Pendiente") {
  const id = randomUUID();
  await sql("insert into appointments (id, clinic_id, patient_id, starts_at, ends_at, status, created_by) values ($1,'c1',$2,$3,$4,$5,'u1')",
    [id, patientId, new Date(start).toISOString(), new Date(start + minutes * 60_000).toISOString(), status]);
  return id;
}
/** Día completo ocupado. */
const fill = async (day = TODAY) => appt(await patient("Ocupa Agenda", `58412${String(++n).padStart(7, "0")}`), instant(day, "08:00"), 600);
const say = (phone: string, text: string, id = `m${++n}`) => handleInbound(store, "c1", { id, phone, text, at: new Date() });
let sender = new FakeSender();
async function flush() {
  const from = sender.sent.length; sender.connected.add("c1");
  const deps: Deps = { store, sender, now: () => new Date(), sleep: async () => {}, random: () => 0.5, log: () => {} };
  await runCycle("c1", deps);
  return sender.sent.slice(from);
}
/** Escribe, deja salir lo encolado y devuelve el texto. */
async function talk(phone: string, text: string) {
  await say(phone, text);
  vi.advanceTimersByTime(1000);
  return (await flush()).filter((m) => m.phone === phone).map((m) => m.text).join("\n---\n");
}
const appts = (patientId?: string) => sql<{ patient_id: string; status: string; starts_at: Date }>(
  "select patient_id, status, starts_at from appointments where ($1::text is null or patient_id=$1) order by starts_at", [patientId ?? null]);
const waitlist = () => sql<{ phone: string; status: string }>("select phone, status from wa_waitlist order by created_at");
const actions = async () => (await sql<{ action: string }>("select action from wa_inbound order by received_at")).map((r) => r.action);
const ANA = "584140000001", LUIS = "584140000002", BETO = "584140000003", NUEVO = "584240000009";

const doctor = () => sql("insert into doctors (id, clinic_id, full_name) values ('d2','c1','Dr Segundo')");
const doctorOf = async (patientId: string) =>
  (await sql<{ doctor_id: string | null }>("select doctor_id from appointments where patient_id=$1 and status='Confirmada'", [patientId])).map((r) => r.doctor_id);
/** El médico `doctorId` (null = dueño) ocupado todo el día. */
const busyAll = async (doctorId: string | null, day = TODAY) => {
  const id = await fill(day);
  await sql("update appointments set doctor_id=$2 where id=$1", [id, doctorId]);
};

describe("horario predeterminado", () => {
  const a: Agenda = { hours: null, busy: [], minutes: 30, now: NOW, currentStart: new Date(0) };
  it("sin horario guardado: L–V 8–12 y 13–17, sin sábados", () => {
    expect(daySlots("2027-01-09", a)).toEqual([]);
    const tomorrow = daySlots("2027-01-05", a);
    expect(tomorrow).toContain(instant("2027-01-05", "13:00"));
    expect(tomorrow.at(-1)).toBe(instant("2027-01-05", "16:30"));
    expect(withinHours(instant("2027-01-05", "17:00"), instant("2027-01-05", "17:30"), null)).toBe(false);
  });
});

describe("varios médicos", () => {
  it("con el dueño ocupado agenda con el otro médico", async () => {
    await doctor(); await busyAll(null);
    const id = await patient("Ana Prueba", ANA, "F");
    expect(await talk(ANA, "necesito una cita para hoy")).toContain("Para hoy");
    await talk(ANA, "1");
    expect(await doctorOf(id)).toEqual(["d2"]);
  });
  it("con todos ocupados no hay cupo ese día", async () => {
    await doctor(); await busyAll(null); await busyAll("d2");
    await patient("Ana Prueba", ANA, "F");
    expect(await talk(ANA, "necesito una cita para hoy")).toContain("ya no tenemos disponibilidad");
  });
  it("con un solo odontólogo la cita queda a su nombre", async () => {
    const id = await patient("Ana Prueba", ANA, "F");
    await talk(ANA, "necesito una cita para hoy");
    await talk(ANA, "1");
    expect(await doctorOf(id)).toEqual([null]);
  });
});

describe("cancelación desde el panel", () => {
  const START = instant(TODAY, "15:00");
  const setup = async () => {
    const ana = await patient("Ana Prueba", ANA, "F");
    await patient("Luis Prueba", LUIS, "M");
    const id = await appt(ana, START, 30, "Cancelada");
    await sql("update appointments set waitlist_pending=true where id=$1", [id]);
    for (const phone of [ANA, LUIS]) {
      await sql("insert into wa_waitlist (id, clinic_id, phone, desired_date) values ($1,'c1',$2,$3)", [randomUUID(), phone, TODAY]);
    }
    return id;
  };
  it("ofrece el rato al siguiente de la fila (no a quien canceló), una sola vez", async () => {
    await setup();
    await store.sweepWaitlist("c1", new Date());
    await store.sweepWaitlist("c1", new Date());
    expect(await waitlist()).toMatchObject([{ phone: ANA, status: "waiting" }, { phone: LUIS, status: "offered" }]);
    expect((await flush()).map((m) => m.phone)).toEqual([LUIS]);
  });
  it("no ofrece fuera del horario de atención ni si la cita volvió a estar en pie", async () => {
    const id = await setup();
    await sql("update appointments set status='Confirmada' where id=$1", [id]);
    await store.sweepWaitlist("c1", new Date());
    await sql("update appointments set status='Cancelada', waitlist_pending=true, starts_at=$2, ends_at=$3 where id=$1",
      [id, new Date(instant(TODAY, "19:00")).toISOString(), new Date(instant(TODAY, "19:30")).toISOString()]);
    await store.sweepWaitlist("c1", new Date());
    expect((await waitlist()).map((w) => w.status)).toEqual(["waiting", "waiting"]);
  });
});
