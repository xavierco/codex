/** Respuestas a la invitación «indíquenos para qué día le gustaría agendar». Reloj fijo: lunes 04/01/2027, 10:00 en Caracas. */
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { instant } from "../src/availability.js";
import { type Deps, resetFailures, runCycle } from "../src/dispatcher.js";
import { handleInbound } from "../src/inbound.js";
import { PgStore } from "../src/store.js";
import { FakeSender } from "./fakes.js";

const NOW = new Date("2027-01-04T14:00:00Z");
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

let sender = new FakeSender();
let n = 0;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  for (const t of ["wa_dispatch_log", "wa_outbound", "wa_inbound", "wa_optout", "wa_reschedule_offers", "wa_booking_sessions", "wa_waitlist", "appointments", "patients", "wa_sessions"]) await sql(`delete from ${t}`);
  await sql("insert into wa_sessions (clinic_id, state, enabled, dry_run, window_start_hour, window_end_hour, max_per_hour, max_per_day) values ('c1','connected',true,false,0,24,200,1000)");
  sender = new FakeSender();
  resetFailures();
});

async function patient(name: string, phone: string) {
  const id = `p${++n}`;
  await sql("insert into patients (id, clinic_id, full_name, id_type, id_number, sex, phone, whatsapp_opt_in, created_by) values ($1,'c1',$2,'V',$3,'F',$4,true,'u1')",
    [id, name, `1000${++n}5678`.slice(-8), `+${phone}`]);
  return id;
}
async function appt(patientId: string, start: number, minutes: number) {
  await sql("insert into appointments (id, clinic_id, patient_id, starts_at, ends_at, status, created_by) values ($1,'c1',$2,$3,$4,'Pendiente','u1')",
    [randomUUID(), patientId, new Date(start).toISOString(), new Date(start + minutes * 60_000).toISOString()]);
}
/** Escribe, deja salir lo encolado y devuelve el texto. */
async function talk(phone: string, text: string) {
  await handleInbound(store, "c1", { id: `m${++n}`, phone, text, at: new Date() });
  vi.advanceTimersByTime(1000);
  const from = sender.sent.length; sender.connected.add("c1");
  const deps: Deps = { store, sender, now: () => new Date(), sleep: async () => {}, random: () => 0.5, log: () => {} };
  await runCycle("c1", deps);
  return sender.sent.slice(from).filter((m) => m.phone === phone).map((m) => m.text).join("\n---\n");
}
const appts = () => sql<{ status: string }>("select status from appointments order by starts_at");

const ANA = "584140000001", BETO = "584140000003";
const ana = () => patient("Ana Prueba", ANA);
const options = (t: string) => t.match(/^\*\d\* /gm) ?? [];
/** Pregunta por una cita que no existe y recibe la invitación a agendar. */
async function invited() {
  expect(await talk(ANA, "¿Cuándo es mi cita?")).toMatch(/para qué día le gustaría agendar|No encontramos una cita/);
  vi.advanceTimersByTime(60_000);
}

describe("respuesta a la invitación a agendar", () => {
  it("«Para agendar» suelto: saluda y ofrece 3 horarios", async () => {
    await ana();
    const offer = await talk(ANA, "Para agendar");
    expect(offer.startsWith("Buenos días, Sra. *Ana Prueba*.")).toBe(true);
    expect(options(offer)).toHaveLength(3);
  });

  it.each(["Para agendar", "agendar", "quiero agendar", "necesito agendar", "reservar", "sacar cita", "pedir cita", "sí", "si quiero", "dale"])(
    "«%s»: 3 horarios próximos sin repetir saludo", async (text) => {
      await ana();
      await invited();
      const offer = await talk(ANA, text);
      expect(offer).toContain("Con mucho gusto. Estos son los horarios disponibles más próximos:");
      expect(offer).not.toContain("Buenos");
      expect(options(offer)).toHaveLength(3);
      expect(offer).toContain("Lunes, 04/01");
      expect(await talk(ANA, "1")).toContain("ha quedado *confirmada*");
      expect(await appts()).toHaveLength(1);
    });

  it.each([["lunes", "lunes, 11/01"], ["mañana", "martes, 05/01"], ["para el martes", "martes, 05/01"], ["29/01", "viernes, 29/01"]])(
    "«%s»: horarios de ese día sin saludo", async (text, day) => {
      await ana();
      await invited();
      const offer = await talk(ANA, text);
      expect(offer).toContain(`Para el *${day}*`);
      expect(offer).not.toContain("Buenos");
    });

  it("día lleno: los más cercanos y lista de espera", async () => {
    await ana();
    await appt(await patient("Ocupa Agenda", BETO), instant("2027-01-05", "08:00"), 600);
    await invited();
    const offer = await talk(ANA, "mañana");
    expect(offer).toContain("ya no tenemos disponibilidad");
    expect(offer).toContain("*ESPERA*");
  });

  it.each(["Para agendar", "sí", "lunes"])("número no registrado, «%s»: pide los datos sin saludar de nuevo", async (text) => {
    await invited();
    const ask = await talk(ANA, text);
    expect(ask).toContain("*nombre y apellido*");
    expect(ask).not.toContain("Buenos");
    expect(await appts()).toHaveLength(0);
  });

  it("si recepción escribe tras la invitación, el asistente no se mete", async () => {
    await invited();
    await store.registerManual("c1", "recepcion-1", ANA, new Date());
    expect(await talk(ANA, "sí")).toBe("");
  });

  it("un «sí» fuera de contexto no agenda", async () => {
    await ana();
    expect(await talk(ANA, "sí")).toBe("");
    await invited();
    vi.advanceTimersByTime(61 * 60_000);
    expect(await talk(ANA, "sí")).toBe("");
    expect(await talk(ANA, "dale")).toBe("");
    expect(await appts()).toHaveLength(0);
  });

  it("la cortesía tras la invitación se trata como siempre y no ofrece horarios", async () => {
    await ana();
    await invited();
    expect(await talk(ANA, "ok gracias")).not.toContain("*1*");
    expect(await talk(ANA, "gracias")).toBe("");
    expect(await appts()).toHaveLength(0);
  });
});

describe("regresiones", () => {
  it("ask_cancel se sigue contestando con 1/2/3", async () => {
    await appt(await ana(), instant("2027-01-11", "09:00"), 30);
    expect(await talk(ANA, "quiero cancelar mi cita")).toContain("*1* Cancelar");
    expect(await talk(ANA, "2")).toContain("se mantiene sin cambios");
    expect((await appts())[0].status).toBe("Pendiente");
  });

  it("reprogramar ofrece horarios y mueve la cita", async () => {
    await appt(await ana(), instant("2027-01-11", "09:00"), 30);
    expect(await talk(ANA, "necesito reprogramar mi cita")).toContain("*3* ");
    expect(await talk(ANA, "1")).toContain("ha quedado *reprogramada*");
  });
});
