/** Fase 5.1 contra el SQL real (PGlite + las migraciones). Reloj fijo: lunes 04/01/2027, 10:00 en Caracas. */
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { instant } from "../src/availability.js";
import { type Deps, resetFailures, runCycle } from "../src/dispatcher.js";
import { parseGestion } from "../src/gestion.js";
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
  await db.exec(readFileSync(new URL("034_wa_web_gestiones_espontaneas.sql", dir), "utf8")); // idempotente
  await sql("insert into clinics (id, name) values ('c1','Consultorio Prueba')");
  await sql("insert into users (id, clinic_id, username, full_name, password_hash, role) values ('u1','c1','u1','Dra A','x','odontologo')");
}, 60_000);
afterAll(() => db.close());
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  for (const t of ["wa_dispatch_log", "wa_outbound", "wa_inbound", "wa_optout", "wa_reschedule_offers", "wa_booking_sessions", "wa_waitlist", "appointments", "patients", "wa_sessions"]) await sql(`delete from ${t}`);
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
const actions = async () => (await sql<{ action: string }>("select action from wa_inbound order by received_at")).map((r) => r.action);
const ANA = "584140000001", LUIS = "584140000002", BETO = "584140000003", NUEVO = "584240000009";


/** Lunes 11/01 a las 9:00 y martes 19/01 a las 15:00. */
const FIRST = instant("2027-01-11", "09:00"), SECOND = instant("2027-01-19", "15:00");
const one = async (status = "Pendiente", sex: string | null = "F") => {
  const id = await patient("Ana Prueba", ANA, sex);
  await appt(id, FIRST, 30, status);
  return id;
};
const state = async () => (await appts()).map((a) => `${a.status} ${a.starts_at.toISOString()}`);
const UNCHANGED = `Pendiente ${new Date(FIRST).toISOString()}`;
const MENU = "*1* Cancelar\n*2* Mantener mi cita\n*3* Reprogramar";
const noBanned = (t: string) => expect(t).not.toMatch(/Saludos cordiales|Paciente:|[ap]\.\s?m\.\*?\./);
/** Deja un recordatorio de 24 h enviado para esa cita. */
async function remind(appointmentId: string, patientId: string, phone = ANA) {
  await sql(`insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, transport, status, sent_at)
    select $1,'c1',$2,$3,'r24',$4,starts_at,'x','baileys','sent',$5 from appointments where id=$2`,
    [randomUUID(), appointmentId, patientId, phone, new Date(Date.now() - 60_000).toISOString()]);
}

describe("detección", () => {
  it.each([
    ["Hola necesito reprogramar mi cita", "reschedule"], ["quiero cambiar mi cita", "reschedule"], ["mover mi cita", "reschedule"], ["reagendar", "reschedule"],
    ["quiero cambiar la hora de mi cita", "reschedule"], ["necesito cambiar la fecha de mi cita", "reschedule"],
    ["quiero cancelar mi cita", "cancel"], ["necesito cancelar", "cancel"], ["no voy a poder ir, cancela mi cita", "cancel"], ["Anular mi cita", "cancel"],
    ["¿Cuándo es mi cita?", "query"], ["cuando es mi cita", "query"], ["a qué hora tengo cita", "query"], ["qué día es mi cita", "query"], ["tengo cita", "query"],
    ["recordar mi cita", "query"], ["CONFIRMO MI CITA", "confirm"], ["sí voy a mi cita", "confirm"],
  ])("%s → %s", (t, kind) => expect(parseGestion(t, NOW)?.kind).toBe(kind));
  it.each(["necesito una cita", "quiero una cita para mañana", "¿Tienen cita?", "cuándo tienen disponibilidad para una cita", "no quiero cancelar mi cita",
    "no quiero reprogramar", "ya cancelé mi cita", "cuánto debo para cancelar la consulta", "cancelar", "si", "2", "gracias", "me duele una muela"])(
    "no es gestión: %s", (t) => expect(parseGestion(t, NOW)).toBeNull());
  it.each([["necesito reprogramar mi cita para el martes", "2027-01-05"], ["quiero cambiar mi cita para el 30/01", "2027-01-30"],
    ["quiero cambiar mi cita de mañana", null], ["reprogramar mi cita", null]])("día pedido: %s", (t, d) => expect(parseGestion(t, NOW)?.date).toBe(d));
});

describe("reprogramar espontáneo", () => {
  it("sin día: saludo, 3 horarios reales y al elegir se mueve la cita", async () => {
    await one();
    const offer = await talk(ANA, "Hola necesito reprogramar mi cita");
    expect(offer).toContain("Buenos días, Sra. *Ana Prueba*.\n\nCon mucho gusto, le ayudamos a *reprogramar* su cita del *lunes, 11/01*");
    expect(offer).toContain("*3* ");
    expect(offer).not.toMatch(/\*4\* |Doc\./);
    noBanned(offer);
    expect(await state()).toEqual([UNCHANGED]);
    const done = await talk(ANA, "1");
    expect(done).toContain("ha quedado *reprogramada*");
    expect(done).toContain("🪪 Doc.");
    expect((await state())[0]).not.toBe(UNCHANGED);
    expect(await actions()).toEqual(["reschedule_offered", "moved_wa"]);
  });
  it("con día: ofrece ese día; 0 mantiene", async () => {
    await one("Confirmada", "M");
    const offer = await talk(ANA, "necesito reprogramar mi cita para el viernes");
    expect(offer).toContain("Sr. *Ana Prueba*");
    expect(offer).toContain("Para el *viernes, 08/01* tenemos disponibilidad");
    expect(await talk(ANA, "0")).toContain("se mantiene sin cambios");
  });
});

describe("cancelar espontáneo en 2 pasos", () => {
  it("1 cancela, avisa a la lista de espera y despide sin ofrecer reprogramar", async () => {
    await one();
    const other = await patient("Luis Prueba", LUIS);
    await sql("insert into wa_waitlist (id, clinic_id, patient_id, phone, desired_date, created_at, updated_at) values ('w1','c1',$1,$2,'2027-01-11',now(),now())", [other, LUIS]);
    const ask = await talk(ANA, "quiero cancelar mi cita");
    expect(ask).toContain("Buenos días, Sra. *Ana Prueba*.\n\nPara evitar errores, ¿nos confirma que desea *cancelar* su cita?");
    expect(ask).toContain(MENU);
    expect(await state()).toEqual([UNCHANGED]);
    vi.advanceTimersByTime(1000);
    await say(ANA, "1");
    const out = await flush();
    const bye = out.filter((m) => m.phone === ANA).map((m) => m.text).join();
    expect(bye).toContain("quedó *cancelada*");
    expect(bye).not.toMatch(/reprogram/i);
    expect(out.some((m) => m.phone === LUIS && m.text.includes("Se liberó un horario"))).toBe(true);
    expect((await state())[0]).toMatch(/^Cancelada/);
  });
  it("2 mantiene, y puede volver a pedirlo", async () => {
    await one();
    await talk(ANA, "necesito cancelar");
    expect(await talk(ANA, "2")).toContain("se mantiene sin cambios");
    expect(await state()).toEqual([UNCHANGED]);
    expect(await talk(ANA, "anular mi cita")).toContain(MENU);
    expect(await talk(ANA, "cancelar")).toContain("quedó *cancelada*");
  });
  it("3 abre la reprogramación sin cancelar", async () => {
    await one();
    await talk(ANA, "no voy a poder ir, cancela mi cita");
    expect(await talk(ANA, "3")).toContain("Estos son los horarios disponibles");
    expect(await state()).toEqual([UNCHANGED]);
    await talk(ANA, "2");
    expect((await state())[0]).toMatch(/^Confirmada/);
    expect((await state())[0]).not.toContain(new Date(FIRST).toISOString());
  });
  it("con una oferta de horarios abierta, pregunta antes de cancelar y el 1 contesta la pregunta", async () => {
    await one();
    await talk(ANA, "reprogramar mi cita");
    expect(await talk(ANA, "quiero cancelar mi cita")).toContain(MENU);
    await talk(ANA, "1");
    expect((await state())[0]).toMatch(/^Cancelada/);
  });
});

describe("consultar la cita", () => {
  it("programada: ficha con menú, sin documento; 1 confirma con comprobante", async () => {
    await one();
    const card = await talk(ANA, "¿Cuándo es mi cita?");
    expect(card).toContain("Buenos días, Sra. *Ana Prueba*.");
    expect(card).toContain("🗓️ *Lunes, 11/01*\n🕐 *9:00");
    expect(card).toContain("Estado: *Programada*");
    expect(card).toContain("*1* Confirmar\n*2* Reprogramar\n*3* Cancelar");
    expect(card).not.toContain("Doc.");
    noBanned(card);
    const receipt = await talk(ANA, "1");
    expect(receipt).toContain("ha quedado *confirmada*");
    expect(receipt).toContain("🪪 Doc.");
    expect((await state())[0]).toMatch(/^Confirmada/);
  });
  it.each([["2", "Estos son los horarios disponibles"], ["3", MENU], ["cancelar", MENU]])("tras la ficha, %s", async (answer, expected) => {
    await one();
    await talk(ANA, "a qué hora tengo cita");
    expect(await talk(ANA, answer)).toContain(expected);
    expect(await state()).toEqual([UNCHANGED]);
  });
  it("confirmada: sin menú", async () => {
    await one("Confirmada");
    const card = await talk(ANA, "qué día es mi cita");
    expect(card).toContain("Estado: *Confirmada*");
    expect(card).toContain("*reprogramar* o *cancelar*");
    expect(card).not.toMatch(/\*1\*|Doc\./);
    expect(await talk(ANA, "reprogramar")).toContain("horarios disponibles");
  });
});

describe("confirmar espontáneo", () => {
  it("programada: confirma y envía comprobante", async () => {
    await one();
    const receipt = await talk(ANA, "confirmo mi cita");
    expect(receipt).toContain("¡Gracias por confirmar, *Ana Prueba*! Su cita ha quedado *confirmada*.");
    expect(receipt).toContain("🪪 Doc.");
    expect((await state())[0]).toMatch(/^Confirmada/);
  });
  it("ya confirmada: la confirma cordialmente", async () => {
    await one("Confirmada");
    const text = await talk(ANA, "sí voy a mi cita");
    expect(text).toContain("Su cita ya se encuentra *confirmada*");
    expect(text).toContain("*Lunes, 11/01*");
  });
});

it("varias citas futuras: atiende la más próxima y menciona la otra", async () => {
  const id = await one();
  await appt(id, SECOND, 30);
  for (const [text, extra] of [["cuando es mi cita", "Estado"], ["quiero cancelar mi cita", MENU], ["reprogramar mi cita", "horarios"], ["confirmo mi cita", "confirmada"]]) {
    const reply = await talk(ANA, text);
    expect(reply).toContain(extra);
    expect(reply).toMatch(/lunes, 11\/01/i);
    expect(reply).toContain("otra cita programada más adelante, el *martes, 19/01*");
  }
});

describe("sin cita que gestionar", () => {
  it("sin citas futuras: informa e invita; el día que responda lo toma la Fase 4", async () => {
    const id = await patient("Ana Prueba", ANA, "F");
    const info = await talk(ANA, "cuándo es mi cita");
    expect(info).toContain("Buenos días, Sra. *Ana Prueba*.\n\nNo registramos citas próximas programadas.");
    expect(info).toContain("para qué día le gustaría agendar");
    noBanned(info);
    expect(await talk(ANA, "cuando es mi cita")).toBe("");
    expect(await talk(ANA, "el viernes")).toContain("Para el *viernes, 08/01* tenemos disponibilidad");
    await talk(ANA, "1");
    expect(await appts(id)).toHaveLength(1);
  });
  it("teléfono compartido: con una sola cita se nombra al paciente", async () => {
    await one();
    await patient("Luis Prueba", ANA, "M");
    const card = await talk(ANA, "cuando es mi cita");
    expect(card).toMatch(/^Buenos días\.\n\nCon mucho gusto\. Estos son los datos de la cita de \*Ana Prueba\*:/);
    expect(await talk(ANA, "1")).toContain("La cita de *Ana Prueba* ha quedado *confirmada*");
  });
  it("teléfono compartido con 2+ pacientes con cita: a recepción", async () => {
    await one();
    await appt(await patient("Luis Prueba", ANA), SECOND, 30);
    const text = await talk(ANA, "quiero cancelar mi cita");
    expect(text).toContain("recepción");
    expect(text).not.toMatch(/Ana|Luis|\*1\*/);
    expect((await state()).every((s) => s.startsWith("Pendiente"))).toBe(true);
    expect(await actions()).toEqual(["gestion_shared"]);
  });
  it("número no registrado: un solo aviso cordial y luego puede agendar", async () => {
    const text = await talk(NUEVO, "quiero cancelar mi cita");
    expect(text).toContain("No encontramos una cita asociada a este número.");
    expect(await talk(NUEVO, "quiero cancelar mi cita")).toBe("");
    expect(await talk(NUEVO, "necesito una cita")).toContain("*nombre y apellido*");
  });
});

describe("no interfiere con lo que ya está en curso", () => {
  it("«necesito una cita» sigue siendo Fase 4", async () => {
    await one();
    expect(await talk(ANA, "necesito una cita")).toContain("Estos son los horarios disponibles más próximos");
    expect(await actions()).toEqual(["booking_offered"]);
  });
  it("con recordatorio vigente, reprogramar conserva las reglas de la Fase 3", async () => {
    const id = await patient("Ana Prueba", ANA);
    await remind(await appt(id, FIRST, 30), id);
    const offer = await talk(ANA, "necesito reprogramar mi cita para el viernes");
    expect(offer).toContain("*viernes, 08/01*");
    expect(offer).not.toContain("Buenos");
  });
  it.each(["cancelar", "cancelar mi cita", "quiero cancelar mi cita", "Hola, quiero cancelar mi cita por favor", "anular mi cita", "3"])(
    "con recordatorio vigente, %j pregunta en 2 pasos", async (text) => {
      const id = await patient("Ana Prueba", ANA);
      await remind(await appt(id, FIRST, 30), id);
      expect(await talk(ANA, text)).toContain(MENU);
      expect(await state()).toEqual([UNCHANGED]);
      expect(await talk(ANA, "1")).toContain("quedó *cancelada*");
      expect((await state())[0]).toMatch(/^Cancelada/);
    });
  it.each([["2", "se mantiene sin cambios"], ["3", "horarios disponibles"]])("con recordatorio vigente, tras la pregunta %s no cancela", async (answer, expected) => {
    const id = await patient("Ana Prueba", ANA);
    await remind(await appt(id, FIRST, 30), id);
    await talk(ANA, "quiero cancelar mi cita");
    expect(await talk(ANA, answer)).toContain(expected);
    expect((await state())[0]).not.toMatch(/^Cancelada/);
  });
  it.each([["1", /ha quedado \*confirmada\*/], ["2", /horarios disponibles/], ["3", /desea \*cancelar\*/]])("respuesta %s al recordatorio intacta", async (answer, expected) => {
    const id = await patient("Ana Prueba", ANA);
    await remind(await appt(id, FIRST, 30), id);
    expect(await talk(ANA, answer)).toMatch(expected);
    expect((await state())[0]).not.toMatch(/^Cancelada/);
  });
  it("repetir «cancelar» antes de que salga la pregunta no cancela", async () => {
    await one();
    await say(ANA, "quiero cancelar mi cita");
    await say(ANA, "quiero cancelar mi cita");
    expect(await state()).toEqual([UNCHANGED]);
  });
  it("los horarios ofrecidos son siempre futuros", async () => {
    await one();
    await talk(ANA, "reprogramar mi cita");
    const [{ slots }] = await sql<{ slots: { starts_at: string }[] }>("select slots from wa_reschedule_offers");
    expect(slots).toHaveLength(3);
    for (const slot of slots) expect(Date.parse(slot.starts_at)).toBeGreaterThan(NOW.getTime());
  });
  it("canceladas, atendidas y reprogramadas no cuentan como cita activa", async () => {
    const id = await patient("Ana Prueba", ANA);
    for (const [i, status] of ["Cancelada", "Atendida", "Reprogramada", "No asistió"].entries()) await appt(id, FIRST + i * 3_600_000, 30, status);
    expect(await talk(ANA, "cuando es mi cita")).toContain("No registramos citas próximas");
  });
  it("con recordatorio vigente, la consulta se responde y «1» confirma", async () => {
    const id = await patient("Ana Prueba", ANA);
    await remind(await appt(id, FIRST, 30), id);
    expect(await talk(ANA, "cuando es mi cita")).toContain("Estado: *Programada*");
    expect(await talk(ANA, "1")).toContain("ha quedado *confirmada*");
  });
  it("una sesión de agendamiento abierta de quien no tiene citas no se interrumpe", async () => {
    await talk(NUEVO, "necesito una cita");
    expect(await talk(NUEVO, "quiero cancelar mi cita")).not.toContain("No encontramos");
  });
  it("chat manual de recepción: no responde", async () => {
    await one();
    await talk(ANA, "cuando es mi cita");
    await store.registerManual("c1", "manual-1", ANA, new Date());
    vi.advanceTimersByTime(1000);
    expect(await talk(ANA, "quiero cancelar mi cita")).toBe("");
    expect((await actions()).at(-1)).toBe("manual_hold");
  });
  it("BAJA y cortesía", async () => {
    await one();
    await talk(ANA, "cuando es mi cita");
    expect(await talk(ANA, "muchas gracias")).toContain("¡Con mucho gusto");
    await say(ANA, "BAJA");
    expect(await talk(ANA, "cuando es mi cita")).toBe("");
  });
  it("modo prueba: no toca la agenda", async () => {
    await bridge(true); await one();
    await say(ANA, "confirmo mi cita");
    await say(ANA, "quiero cancelar mi cita");
    expect(await state()).toEqual([UNCHANGED]);
    expect(await actions()).toEqual(["sim_confirm", "sim_ask_cancel"]);
  });
});
