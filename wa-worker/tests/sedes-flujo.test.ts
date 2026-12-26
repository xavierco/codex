/** Sedes en el flujo determinista (sin IA), contra el SQL real. Reloj: lunes 04/01/2027, 10:00 en Caracas. */
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { instant } from "../src/availability.js";
import { parseBooking } from "../src/booking.js";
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
  await sql("insert into clinics (id, name) values ('c1','Consultorio Prueba')");
  await sql("insert into users (id, clinic_id, username, full_name, password_hash, role) values ('u1','c1','u1','Dra A','x','odontologo')");
}, 60_000);
afterAll(() => db.close());
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  for (const t of ["wa_dispatch_log", "wa_outbound", "wa_inbound", "wa_optout", "wa_booking_sessions", "wa_waitlist", "appointments", "clinic_branches", "patients", "wa_reschedule_offers", "wa_sessions"]) await sql(`delete from ${t}`);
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
const ANA = "584140000001";
const branch = (id: string, name: string, address: string, def = false, active = true) =>
  sql("insert into clinic_branches (id, clinic_id, name, address, is_default, is_active) values ($1,'c1',$2,$3,$4,$5)", [id, name, address, def, active]);
const two = async () => { await branch("s1", "Sede Centro", "Av. Uno", true); await branch("s2", "Norte", "Calle Dos"); };
const rows = () => sql<{ id: string; branch_id: string | null; status: string; starts_at: Date }>("select id, branch_id, status, starts_at from appointments order by starts_at");
const TOMORROW = instant("2027-01-05", "09:00");
async function booked(branchId: string | null) {
  const id = await appt(await patient("Ana Pérez", ANA), TOMORROW, 30, "Confirmada");
  await sql("update appointments set branch_id=$2 where id=$1", [id, branchId]);
  return id;
}

describe("agendar sin IA", () => {
  it("con 2+ sedes pregunta antes de confirmar, guarda la elegida y la muestra", async () => {
    await two();
    await patient("Ana Pérez", ANA);
    await talk(ANA, "necesito una cita para mañana");
    const ask = await talk(ANA, "1");
    expect(ask).toContain("*1* *Sede Centro*\nAv. Uno\n*2* *Sede Norte*\nCalle Dos");
    expect(await rows()).toEqual([]);
    const receipt = await talk(ANA, "2");
    expect(receipt).toContain("*confirmada*");
    expect(receipt).toContain("📍 *Sede Norte*\nCalle Dos");
    expect((await rows()).map((r) => r.branch_id)).toEqual(["s2"]);
  });
  it("acepta el nombre de la sede y repregunta si no se entiende", async () => {
    await two();
    await patient("Ana Pérez", ANA);
    await talk(ANA, "necesito una cita para mañana");
    await talk(ANA, "1");
    expect(await talk(ANA, "la que sea")).toContain("no logramos identificar la sede");
    await talk(ANA, "en la del centro por favor");
    expect((await rows()).map((r) => r.branch_id)).toEqual(["s1"]);
  });
  it("con 0 responde no reserva", async () => {
    await two();
    await patient("Ana Pérez", ANA);
    await talk(ANA, "necesito una cita para mañana");
    await talk(ANA, "1");
    await talk(ANA, "0");
    expect(await rows()).toEqual([]);
  });
  it.each([[0], [1]])("con %i sede activa no pregunta", async (count) => {
    if (count) await branch("s1", "Sede Centro", "Av. Uno", true);
    await branch("off", "Cerrada", "", false, false);
    await patient("Ana Pérez", ANA);
    await talk(ANA, "necesito una cita para mañana");
    const receipt = await talk(ANA, "1");
    expect(receipt).toContain("*confirmada*");
    expect(receipt.includes("📍")).toBe(count === 1);
    expect((await rows()).map((r) => r.branch_id)).toEqual([count ? "s1" : null]);
  });
});

describe("cambiar o conservar la sede", () => {
  it("reprogramar conserva la sede", async () => {
    await two();
    await booked("s2");
    expect(await talk(ANA, "quiero reprogramar mi cita")).toContain("horarios disponibles");
    const done = await talk(ANA, "1");
    expect(done).toContain("📍 *Sede Norte*");
    expect((await rows()).map((r) => r.branch_id)).toEqual(["s2"]);
  });
  it("«cambiar de sede» pregunta, actualiza solo la sede y lo confirma", async () => {
    await two();
    await booked("s1");
    expect(await talk(ANA, "quiero cambiar de sede")).toContain("¿A cuál de nuestras sedes");
    const done = await talk(ANA, "2");
    expect(done).toContain("Actualizamos la sede");
    expect(done).toContain("📍 *Sede Norte*");
    const [a] = await rows();
    expect([a.branch_id, a.status, new Date(a.starts_at).getTime()]).toEqual(["s2", "Confirmada", TOMORROW]);
  });
  it("«0» la deja como está", async () => {
    await two();
    await booked("s1");
    await talk(ANA, "quiero cambiar de sede");
    expect(await talk(ANA, "0")).toContain("📍 *Sede Centro*");
    expect((await rows()).map((r) => [r.branch_id, r.status])).toEqual([["s1", "Confirmada"]]);
  });
  it("«reprogramar en otra sede» cambia la sede y ofrece horarios", async () => {
    await two();
    await booked("s1");
    await talk(ANA, "quiero reprogramar mi cita en otra sede");
    expect(await talk(ANA, "2")).toContain("horarios disponibles");
    expect((await rows())[0].branch_id).toBe("s2");
  });
  it("en modo prueba no toca la agenda", async () => {
    await two();
    await booked("s1");
    await bridge(true);
    await talk(ANA, "quiero cambiar de sede");
    await talk(ANA, "2");
    expect((await rows())[0].branch_id).toBe("s1");
  });
  it("solo detecta pedidos de cambio", () => {
    for (const t of ["quiero cambiar de sede", "pueden pasar mi cita a otra sede", "cambiar la sede"]) expect(parseBooking(t, NOW).branchChange, t).toBe(true);
    for (const t of ["¿tienen otra sede?", "no quiero cambiar de sede", "necesito una cita en la sede norte"]) expect(parseBooking(t, NOW).branchChange, t).toBe(false);
  });
});

describe("lista de espera", () => {
  it("con 2+ sedes pregunta la sede antes de reservar el hueco", async () => {
    await two();
    const p = await patient("Ana Pérez", ANA);
    await sql(`insert into wa_waitlist (id, clinic_id, patient_id, phone, desired_date, status, offered_starts_at, offered_ends_at, offer_expires_at)
      values ('w1','c1',$1,$2,'2027-01-05','offered',$3,$4,$5)`,
      [p, ANA, new Date(TOMORROW).toISOString(), new Date(TOMORROW + 30 * 60_000).toISOString(), new Date(NOW.getTime() + 45 * 60_000).toISOString()]);
    await sql(`insert into wa_outbound (id, clinic_id, patient_id, kind, to_phone, appt_starts_at, template, transport, status, sent_at, payload)
      values ('o1','c1',$1,'waitlist_offer',$2,$3,'wa_web_waitlist_offer','baileys','sent',$4,'{"waitlistId":"w1"}')`,
      [p, ANA, new Date(TOMORROW).toISOString(), NOW.toISOString()]);
    vi.advanceTimersByTime(1000);
    expect(await talk(ANA, "si")).toContain("*Sede Norte*");
    expect(await rows()).toEqual([]);
    expect(await talk(ANA, "1")).toContain("📍 *Sede Centro*");
    expect((await rows()).map((r) => r.branch_id)).toEqual(["s1"]);
    expect((await sql<{ status: string }>("select status from wa_waitlist"))[0].status).toBe("booked");
  });
});
