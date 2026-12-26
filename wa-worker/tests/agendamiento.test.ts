/** Fase 4 contra el SQL real (PGlite + las migraciones de la app). Reloj fijo: lunes 04/01/2027, 10:00 en Caracas. */
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { instant } from "../src/availability.js";
import { renderBooking } from "../src/booking-messages.js";
import { isBookingRequest, parseBooking, parseDocument, parseName } from "../src/booking.js";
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
  for (const t of ["wa_dispatch_log", "wa_outbound", "wa_inbound", "wa_optout", "wa_booking_sessions", "wa_waitlist", "appointments", "patients", "wa_sessions"]) await sql(`delete from ${t}`);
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

describe("detección y lectura", () => {
  it.each(["necesito una cita", "Quiero una cita", "agendar cita", "pedir cita", "Cita para hoy", "cita para mañana", "cita para el sábado", "disponibilidad",
    "¿Tienen cita?", "sacar cita", "apartar cita", "hola necesito una cita para hoy"])("pide cita: %s", (t) => expect(isBookingRequest(t)).toBe(true));
  it.each(["si", "gracias", "cancelar mi cita", "no puedo ir a la cita para mañana", "quiero reprogramar la cita", "a qué hora es mi cita", "2"])(
    "no pide cita: %s", (t) => expect(isBookingRequest(t)).toBe(false));
  it.each([["necesito una cita para hoy", TODAY], ["quiero cita para mañana", "2027-01-05"], ["cita para pasado mañana", "2027-01-06"],
    ["necesito una cita el sábado", "2027-01-09"], ["quiero una cita para el 30/01", "2027-01-30"], ["buenos días, necesito una cita", null]])(
    "fecha: %s", (t, d) => expect(parseBooking(t, NOW).date).toBe(d));
  it("documento y nombre", () => {
    expect(parseDocument("V-12.345.678")).toEqual({ type: "V", number: "12345678" });
    expect(parseDocument("mi cédula es 9876543")).toEqual({ type: "V", number: "9876543" });
    expect(parseDocument("pasaporte AB123456")).toEqual({ type: "P", number: "AB123456" });
    for (const bad of ["1234", "no sé", "Juan"]) expect(parseDocument(bad)).toBeNull();
    expect(parseName("me llamo pedro pérez")).toBe("Pedro Pérez");
    expect(parseName("Domingo de la Cruz")).toBe("Domingo de la Cruz");
    for (const bad of ["Pedro", "quiero una cita", "hola buenas", "12345"]) expect(parseName(bad)).toBeNull();
  });
  it.each([["F", "Sra. *Ana Prueba*"], ["M", "Sr. *Ana Prueba*"], [null, ", *Ana Prueba*"]])("tratamiento según sexo %s", (sex, expected) => {
    const text = renderBooking("booking_slots", { v: "near", greet: true, name: "Ana Prueba", sex, clinic: "C", now: NOW, slots: [] });
    expect(text).toContain(expected);
    expect(text.startsWith("Buenos días")).toBe(true);
    if (!sex) expect(text).not.toMatch(/Sra?\./);
  });
});

describe("paciente existente", () => {
  it("con cupo hoy: ofrece 3, reserva y envía comprobante enmascarado sin repetir saludo", async () => {
    const id = await patient("Ana Prueba", ANA, "F");
    const offer = await talk(ANA, "hola necesito una cita para hoy");
    expect(offer).toContain("Buenos días, Sra. *Ana Prueba*.");
    expect(offer).toContain("Buenos días, Sra. *Ana Prueba*. Con mucho gusto le ayudamos.\n\nPara hoy, *lunes, 04/01* tenemos disponibilidad en estos horarios:");
    expect(offer).toContain("*3* ");
    expect(offer).not.toMatch(/\*4\*|ESPERA|Doc\.|Saludos cordiales/);
    expect(await appts(id)).toHaveLength(0);
    const receipt = await talk(ANA, "1");
    expect(receipt).toMatch(/^¡Excelente, \*Ana Prueba\*! Su cita ha quedado \*confirmada\*\.\n\n🗓️ \*Lunes, 04\/01\*\n🕐 \*[^\n]+\*\n🪪 Doc\. V-\*\*\*\*\d{4}\n\nSerá un placer atenderle\.\n\n¡Le esperamos!\n\*Consultorio Prueba\*$/);
    expect(receipt).not.toMatch(/Buenos|Saludos cordiales/);
    expect(await appts(id)).toMatchObject([{ status: "Confirmada" }]);
    expect(await actions()).toEqual(["booking_offered", "booked_wa"]);
  });
  it("sin cupo hoy: opciones cercanas y lista de espera", async () => {
    await patient("Ana Prueba", ANA, "F"); await fill();
    const offer = await talk(ANA, "necesito una cita para hoy");
    expect(offer).toContain("Buenos días, Sra. *Ana Prueba*. Con mucho gusto le ayudamos.\n\nLamentamos informarle que para hoy, *lunes, 04/01* ya no tenemos disponibilidad");
    expect(offer).toContain("responda *ESPERA* (o *4*)");
    expect(offer).toContain("Martes, 05/01");
    expect(await talk(ANA, "4")).toContain("lista de espera para hoy, lunes, 04/01");
    expect(await waitlist()).toEqual([{ phone: ANA, status: "waiting" }]);
  });
  it("otro día recalcula sin saludo y 0 cierra sin cita", async () => {
    const id = await patient("Ana Prueba", ANA);
    await talk(ANA, "quiero una cita");
    const other = await talk(ANA, "mejor el viernes");
    expect(other).toContain("Con mucho gusto. Para el *viernes, 08/01* tenemos disponibilidad");
    expect(other).not.toContain("Buenos");
    expect(await talk(ANA, "0")).toContain("no reservamos ninguna cita");
    expect(await appts(id)).toHaveLength(0);
  });
  it.each([["cita para el viernes", "Para el *viernes, 08/01* tenemos"], ["quiero una cita", "Estos son los horarios disponibles más próximos:"]])(
    "oferta inicial saluda: %s", async (text, expected) => {
      await patient("Ana Prueba", ANA);
      const offer = await talk(ANA, text);
      expect(offer.startsWith("Buenos días, *Ana Prueba*. Con mucho gusto le ayudamos.\n\n")).toBe(true);
      expect(offer).toContain(expected);
    });
  it("con la conversación abierta, un «Hola, necesito una cita» vuelve a saludar", async () => {
    await patient("Ana Prueba", ANA, "F");
    await talk(ANA, "quiero una cita");
    expect(await talk(ANA, "Hola doctora necesito una cita para hoy urgente")).toContain("Buenos días, Sra. *Ana Prueba*. Con mucho gusto le ayudamos.\n\nPara hoy");
  });
  it("con la conversación abierta, volver a pedir cita sin «Hola» ni día es un inicio", async () => {
    await patient("Ana Prueba", ANA, "F");
    await talk(ANA, "quiero una cita");
    expect((await talk(ANA, "necesito una cita")).startsWith("Buenos días, Sra. *Ana Prueba*. Con mucho gusto le ayudamos.\n\n")).toBe(true);
  });
  it("pedir otro día con «cita» en la misma conversación no repite el saludo", async () => {
    await patient("Ana Prueba", ANA);
    await talk(ANA, "quiero una cita");
    const other = await talk(ANA, "necesito una cita para el viernes");
    expect(other.startsWith("Con mucho gusto. Para el *viernes, 08/01* tenemos disponibilidad")).toBe(true);
  });
  it("tras un recordatorio, pedir cita sin «Hola» saluda aunque la sesión vieja siga abierta", async () => {
    const id = await patient("Ana Prueba", ANA);
    await talk(ANA, "quiero una cita");
    const start = instant("2027-01-05", "15:00");
    const a = await appt(id, start, 30);
    await sql(`insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, transport, status, sent_at)
      values ('r1','c1',$1,$2,'r24',$3,$4,'x','baileys','sent',$5)`, [a, id, ANA, new Date(start).toISOString(), new Date().toISOString()]);
    expect((await talk(ANA, "necesito una cita para el viernes")).startsWith("Buenos días, *Ana Prueba*. Con mucho gusto le ayudamos.\n\n")).toBe(true);
  });
  it("si el primer saludo no llegó a salir, el mensaje que lo reemplaza saluda", async () => {
    await patient("Ana Prueba", ANA, "F");
    await say(ANA, "quiero una cita");
    expect(await talk(ANA, "mejor el viernes")).toContain("Buenos días, Sra. *Ana Prueba*.");
  });
  it("sin doble reserva: si el hueco se ocupó ofrece otros; y el mensaje repetido no duplica", async () => {
    const a = await patient("Ana Prueba", ANA), b = await patient("Luis Prueba", LUIS);
    await talk(ANA, "cita para mañana"); await talk(LUIS, "cita para mañana");
    await talk(ANA, "1");
    expect(await talk(LUIS, "1")).toContain("ese horario acaba de ocuparse");
    expect(await appts(b)).toHaveLength(0);
    await say(LUIS, "1", "dup"); await say(LUIS, "1", "dup");
    const all = await appts();
    expect(all).toHaveLength(2);
    expect(new Set(all.map((x) => +new Date(x.starts_at))).size).toBe(2);
    expect(await appts(a)).toHaveLength(1);
  });
  it("teléfono compartido: no adivina, pasa a recepción y avisa una sola vez", async () => {
    await patient("Uno Prueba", ANA); await patient("Dos Prueba", ANA);
    expect(await talk(ANA, "necesito una cita")).toContain("recepción le confirmará");
    expect(await talk(ANA, "necesito una cita")).toBe("");
    expect(await actions()).toEqual(["booking_shared", "booking_shared"]);
  });
  it("modo prueba: simula sin crear citas ni pacientes", async () => {
    await bridge(true);
    await talk(NUEVO, "cita para mañana");
    await talk(NUEVO, "Pedro Ficticio"); await talk(NUEVO, "12345678"); await talk(NUEVO, "si"); await talk(NUEVO, "1");
    expect(await appts()).toHaveLength(0);
    expect(await sql("select 1 from patients")).toHaveLength(0);
    expect((await actions()).at(-1)).toBe("sim_booked_wa");
  });
  it("un SI a un recordatorio sigue confirmando aunque haya pedido otra cita antes", async () => {
    const id = await patient("Ana Prueba", ANA);
    await talk(ANA, "necesito una cita");
    vi.advanceTimersByTime(60_000);
    const start = instant("2027-01-05", "15:00");
    const a = await appt(id, start, 30);
    await sql(`insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, transport, status, sent_at)
      values ('r1','c1',$1,$2,'r24',$3,$4,'x','baileys','sent',$5)`, [a, id, ANA, new Date(start).toISOString(), new Date().toISOString()]);
    await say(ANA, "si");
    expect(await appts(id)).toMatchObject([{ status: "Confirmada" }]);
  });
});

describe("paciente nuevo", () => {
  it("nombre → documento → SI → horarios → comprobante enmascarado", async () => {
    const ask = await talk(NUEVO, "Hola, necesito una cita para mañana");
    expect(ask).toContain("Buenos días. Con mucho gusto le ayudamos a agendar su cita.");
    expect(await talk(NUEVO, "pedro ficticio")).toContain("Gracias, *Pedro Ficticio*. Ahora, ¿sería tan amable de indicarnos su número de *cédula o pasaporte*?");
    expect(await talk(NUEVO, "123")).toContain("no parece completo");
    expect(await talk(NUEVO, "V-12345678")).toContain("Responda *SI* o *NO*");
    const offer = await talk(NUEVO, "si");
    expect(offer).toContain("su registro quedó listo");
    expect(offer).toContain("Martes, 05/01");
    expect(offer).not.toMatch(/Buenos|Doc\./);
    const receipt = await talk(NUEVO, "2");
    expect(receipt).toMatch(/\*Pedro Ficticio\*! Su cita ha quedado \*confirmada\*[\s\S]*🪪 Doc\. V-\*\*\*\*5678/);
    expect(receipt).not.toContain("12345678");
    const [p] = await sql("select id_type, id_number, phone, whatsapp_opt_in, provisional from patients");
    expect(p).toEqual({ id_type: "V", id_number: "12345678", phone: `+${NUEVO}`, whatsapp_opt_in: true, provisional: true });
    expect(await appts()).toMatchObject([{ status: "Confirmada" }]);
    expect(await sql("select 1 from wa_booking_sessions where draft_doc is not null or draft_name is not null")).toHaveLength(0);
  });
  it("NO autoriza: queda registrado sin consentimiento, sin cita y con la sesión cerrada", async () => {
    await talk(NUEVO, "quiero una cita"); await talk(NUEVO, "Pedro Ficticio"); await talk(NUEVO, "12345678");
    const bye = await talk(NUEVO, "no");
    expect(bye).toContain("respetamos su decisión");
    expect(bye).toContain("recepción");
    expect(await sql("select whatsapp_opt_in from patients")).toEqual([{ whatsapp_opt_in: false }]);
    expect(await appts()).toHaveLength(0);
    expect(await sql("select step from wa_booking_sessions")).toEqual([{ step: "canceled" }]);
  });
  it("documento ya registrado: no duplica ni vincula, va a revisión", async () => {
    await patient("Ana Prueba", ANA);
    const [{ id_number }] = await sql<{ id_number: string }>("select id_number from patients");
    await talk(NUEVO, "quiero una cita"); await talk(NUEVO, "Pedro Ficticio");
    expect(await talk(NUEVO, id_number)).toContain("recepción le confirmará");
    expect(await sql("select 1 from patients")).toHaveLength(1);
    expect((await actions()).at(-1)).toBe("booking_duplicate_doc");
  });
  it("respuestas no entendidas: a la tercera pasa a una persona (sin bucle)", async () => {
    await talk(NUEVO, "quiero una cita");
    await talk(NUEVO, "cuanto cuesta?"); await talk(NUEVO, "cuanto cuesta?");
    expect(await talk(NUEVO, "cuanto cuesta?")).toContain("recepción");
    expect(await talk(NUEVO, "cuanto cuesta?")).toBe("");
  });
  it("sesión vencida y BAJA", async () => {
    await talk(NUEVO, "quiero una cita");
    vi.advanceTimersByTime(3 * 3_600_000);
    expect(await talk(NUEVO, "Pedro Ficticio")).toBe("");
    await say(NUEVO, "BAJA");
    expect(await talk(NUEVO, "quiero una cita")).toBe("");
  });
});

describe("sede desactivada", () => {
  it("al reprogramar por WhatsApp la cita pasa a la principal activa", async () => {
    const ana = await patient("Ana Prueba", ANA);
    await sql("insert into clinic_branches (id, clinic_id, name, is_default, is_active) values ('s_on','c1','Centro',true,true), ('s_off','c1','Vieja',false,false) on conflict (id) do nothing");
    const id = await appt(ana, instant("2027-01-06", "10:00"), 30);
    await sql("update appointments set branch_id='s_off' where id=$1", [id]);
    await talk(ANA, "reprogramar");
    await talk(ANA, "1");
    expect(await sql("select branch_id from appointments where id=$1", [id])).toEqual([{ branch_id: "s_on" }]);
    await sql("update appointments set branch_id=null");
    await sql("delete from clinic_branches");
  });
});

describe("lista de espera y cancelaciones", () => {
  /** Hoy lleno; la cita de las 15:00 es de Ana y tiene recordatorio. Luis y Beto esperan (en ese orden). */
  async function setup() {
    const ana = await patient("Ana Prueba", ANA), luis = await patient("Luis Prueba", LUIS, "M"), beto = await patient("Beto Prueba", BETO);
    const other = await patient("Ocupa Agenda", "584120000000");
    await appt(other, instant(TODAY, "08:00"), 420); await appt(other, instant(TODAY, "15:30"), 150);
    const start = instant(TODAY, "15:00");
    const a = await appt(ana, start, 30);
    await sql(`insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, transport, status, sent_at)
      values ('r1','c1',$1,$2,'r24',$3,$4,'x','baileys','sent',$5)`, [a, ana, ANA, new Date(start).toISOString(), new Date().toISOString()]);
    for (const phone of [LUIS, BETO]) {
      await talk(phone, "cita para hoy");
      await talk(phone, "espera");
      vi.advanceTimersByTime(1000);
    }
    return { luis, beto, start };
  }
  // Dos pasos: pide cancelar, recibe la pregunta y lo confirma.
  const cancel = async () => { await talk(ANA, "cancelar"); await say(ANA, "cancelar"); vi.advanceTimersByTime(1000); return flush(); };

  it("la cancelación avisa al primero y con SI reserva", async () => {
    const { luis, start } = await setup();
    const sent = await cancel();
    const offer = sent.find((m) => m.phone === LUIS)!.text;
    expect(offer).toContain("Sr. *Luis Prueba*");
    expect(offer).toContain("3:00 p. m.");
    expect(offer).toContain("*SI*");
    expect(sent.some((m) => m.phone === BETO)).toBe(false);
    const receipt = await talk(LUIS, "si");
    expect(receipt).toMatch(/\*Luis Prueba\*! Su cita ha quedado \*confirmada\*[\s\S]*🪪 Doc\. V-\*\*\*\*\d{4}/);
    expect((await appts(luis)).map((x) => +new Date(x.starts_at))).toEqual([start]);
    expect(await waitlist()).toEqual([{ phone: LUIS, status: "booked" }, { phone: BETO, status: "waiting" }]);
  });
  it("reprogramar por WhatsApp ofrece el horario anterior a la lista de espera", async () => {
    const { luis } = await setup();
    await talk(ANA, "reprogramar");
    await say(ANA, "1"); vi.advanceTimersByTime(1000);
    const sent = await flush();
    expect(sent.find((m) => m.phone === LUIS)?.text).toContain("Se liberó un horario");
    expect(sent.some((m) => m.phone === BETO)).toBe(false);
    expect(await appts(luis)).toHaveLength(0);
  });
  it("reprogramada desde el panel: el horario anterior se ofrece una sola vez", async () => {
    await setup();
    await sql("update appointments set status='Reprogramada', waitlist_pending=true where patient_id in (select id from patients where full_name='Ana Prueba')");
    expect((await flush()).filter((m) => m.text.includes("Se liberó un horario")).map((m) => m.phone)).toEqual([LUIS]);
    expect(await flush()).toHaveLength(0);
    expect(await sql("select 1 from appointments where waitlist_pending")).toHaveLength(0);
  });
  it("NO pasa al siguiente", async () => {
    await setup(); await cancel();
    await say(LUIS, "no"); vi.advanceTimersByTime(1000);
    const sent = await flush();
    expect(sent.find((m) => m.phone === LUIS)!.text).toContain("dejamos pasar");
    expect(sent.find((m) => m.phone === BETO)!.text).toContain("Se liberó un horario");
    expect(await waitlist()).toEqual([{ phone: LUIS, status: "canceled" }, { phone: BETO, status: "offered" }]);
  });
  it("a los 45 minutos vence y pasa al siguiente; el SI tardío no reserva", async () => {
    const { luis } = await setup(); await cancel();
    vi.advanceTimersByTime(46 * 60_000);
    expect((await flush()).map((m) => m.phone)).toEqual([BETO]);
    expect(await talk(LUIS, "si")).toContain("ya no está disponible");
    expect(await appts(luis)).toHaveLength(0);
  });
  it("si el horario se ocupó, avisa y ofrece alternativas", async () => {
    const { luis, start } = await setup(); await cancel();
    await appt(await patient("Otro Ficticio", "584120000001"), start, 30);
    const taken = await talk(LUIS, "si");
    expect(taken).toContain("ya no está disponible");
    expect(taken).toContain("*1* ");
    expect(await appts(luis)).toHaveLength(0);
  });
  it("BAJA no recibe el aviso", async () => {
    await setup();
    await say(LUIS, "BAJA");
    expect((await cancel()).filter((m) => m.phone === LUIS)).toHaveLength(0);
    expect(await waitlist()).toEqual([{ phone: LUIS, status: "canceled" }, { phone: BETO, status: "offered" }]);
  });
  it("modo prueba: simula el aviso sin cancelar ni reservar", async () => {
    await bridge(true);
    await setup();
    await cancel(); await talk(LUIS, "si");
    expect(await sql("select 1 from appointments where status='Cancelada'")).toHaveLength(0);
    expect(await appts()).toHaveLength(3);
    expect((await waitlist())[0].status).toBe("booked");
  });
});
