/** Fase 5.2 contra el SQL real (PGlite + las migraciones) y fetch simulado. Reloj fijo: lunes 04/01/2027, 10:00 en Caracas. */
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createBrain, greeting, isScriptKey, isUngrounded, polish, shouldGreet, SYSTEM_PROMPT } from "../src/ai-brain.js";
import { normalizeDate, normalizeTime, runTool, type TurnState } from "../src/ai-tools.js";
import { instant } from "../src/availability.js";
import { loadConfig } from "../src/config.js";
import { MANUAL_MS } from "../src/limits.js";
import { resetFailures, runInteractive, type Deps } from "../src/dispatcher.js";
import { buildText } from "../src/dispatcher.js";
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

const ANA = "584140000001", NUEVO = "584240000009";

beforeAll(async () => {
  const dir = new URL("../../migrations/", import.meta.url);
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) await db.exec(readFileSync(new URL(name, dir), "utf8"));
  await db.exec(readFileSync(new URL("035_wa_web_ai_haiku.sql", dir), "utf8")); // idempotente
  await sql("insert into clinics (id, name, address) values ('c1','Consultorio Prueba','Av. Uno')");
  await sql("insert into users (id, clinic_id, username, full_name, password_hash, role) values ('u1','c1','u1','Dra A','x','odontologo')");
}, 60_000);
afterAll(() => db.close());
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  for (const t of ["wa_ai_messages", "wa_ai_usage", "wa_dispatch_log", "wa_outbound", "wa_inbound", "wa_optout", "wa_booking_sessions", "wa_waitlist", "wa_reschedule_offers", "appointments", "clinic_branches", "patients", "wa_sessions"]) await sql(`delete from ${t}`);
  await sql(`insert into wa_sessions (clinic_id, state, enabled, dry_run, window_start_hour, window_end_hour, max_per_hour, max_per_day, ai_enabled, ai_knowledge_base)
    values ('c1','connected',true,false,8,20,200,1000,true,'Consulta: $30. Limpieza: $40.')`);
  resetFailures();
});

async function patient(id = "p1", name = "Ana Prueba", phone = ANA) {
  await sql("insert into patients (id, clinic_id, full_name, id_type, id_number, sex, phone, whatsapp_opt_in, created_by) values ($1,'c1',$2,'V',$4,'F',$3,true,'u1')", [id, name, `+${phone}`, id === "p1" ? "12345678" : `900000${id.length}${phone.slice(-3)}`]);
  return id;
}
async function appt(patientId: string, start: number, status = "Pendiente") {
  const id = randomUUID();
  await sql("insert into appointments (id, clinic_id, patient_id, starts_at, ends_at, status, created_by) values ($1,'c1',$2,$3,$4,$5,'u1')",
    [id, patientId, new Date(start).toISOString(), new Date(start + 30 * 60_000).toISOString(), status]);
  return id;
}

type Step = Record<string, unknown> | ((body: any) => Record<string, unknown>) | Error | number;
const usage = { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 50 };
const say = (text: string) => ({ stop_reason: "end_turn", content: [{ type: "text", text }], usage });
let toolIds = 0;
const use = (name: string, input: Record<string, unknown> = {}) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: `t${++toolIds}`, name, input }], usage });
const lastResult = (body: any) => body.messages.at(-1).content[0];

function setup(steps: Step[], apiKey = "test-key") {
  const bodies: any[] = [];
  const headers: Record<string, string>[] = [];
  const fetchMock = vi.fn(async (_url: unknown, init: any) => {
    const body = JSON.parse(init.body);
    bodies.push(body); headers.push(init.headers);
    const step = steps.shift();
    if (step === undefined) throw new Error("sin_guion");
    if (step instanceof Error) throw step;
    if (typeof step === "number") return new Response("{}", { status: step });
    return Response.json(typeof step === "function" ? step(body) : step);
  });
  const logs: [string, Record<string, unknown>][] = [];
  const brain = createBrain({ store, apiKey, model: "claude-haiku-4-5-20251001", timeoutMs: 1000, fetch: fetchMock as never, log: (e, d) => logs.push([e, d]) });
  let n = 0;
  const send = (text: string, phone = ANA, id = `m${++n}-${randomUUID()}`) => handleInbound(store, "c1", { id, phone, text, at: new Date() }, { brain });
  return { bodies, headers, fetchMock, send, logs };
}
const replies = async () => (await sql<{ text: string }>("select payload->>'text' as text from wa_outbound where kind='ai_reply' order by created_at, ctid")).map((r) => r.text);
const appts = () => sql<{ status: string; starts_at: Date; patient_id: string }>("select status, starts_at, patient_id from appointments order by starts_at");
const inbound = () => sql<{ action: string; needs_review: boolean }>("select action, needs_review from wa_inbound order by received_at");

describe("cerebro Haiku", () => {
  it("varias herramientas y agenda con el motor real; el comprobante lo redacta el sistema", async () => {
    await patient();
    const t = setup([use("get_patient_context"), use("check_available_slots", { date_from: "2027-01-05" }), use("book_appointment", { date: "2027-01-05", time: "09:00", patient_id: "p1" })]);
    expect(await t.send("quiero una cita mañana a las 9")).toMatchObject({ intent: "ai" });
    expect(JSON.parse(lastResult(t.bodies[1]).content).patients[0]).toMatchObject({ patient_id: "p1", document: "V-****5678" });
    expect(JSON.parse(lastResult(t.bodies[2]).content).slots).toHaveLength(5);
    expect(await appts()).toMatchObject([{ status: "Confirmada", patient_id: "p1" }]);
    const [reply] = await replies();
    expect(reply).toContain("Ana Prueba");
    expect(reply).toContain("🗓️ *Martes, 05/01*");
    expect(reply).toContain("🪪 Doc. V-****5678");
    expect(reply).not.toContain("12345678");
    expect(await inbound()).toEqual([{ action: "ai_booked", needs_review: true }]);
    expect(t.headers[0]).toMatchObject({ "anthropic-version": "2023-06-01", "x-api-key": "test-key" });
    expect(t.bodies[0].model).toBe("claude-haiku-4-5-20251001");
    expect(t.bodies[0].system[0].cache_control).toEqual({ type: "ephemeral" });
    expect(await sql("select turns, input_tokens::int as i, output_tokens::int as o, cache_read_tokens::int as c from wa_ai_usage")).toEqual([{ turns: 1, i: 300, o: 60, c: 150 }]);
  });

  it("paciente nuevo: crea ficha; no agenda un horario ocupado o fuera de horario", async () => {
    await appt(await patient("x", "Otra Persona", "584120000000"), instant("2027-01-05", "09:00"));
    const data = { full_name: "Pedro Pérez", document: "V-7654321", consent_reminders: true };
    const t = setup([use("book_appointment", { date: "2027-01-05", time: "09:00", ...data }), (b) => {
      expect(lastResult(b)).toMatchObject({ is_error: true });
      return use("book_appointment", { date: "2027-01-05", time: "10:00", ...data });
    }]);
    await t.send("Soy Pedro Pérez, V-7654321, mañana a las 9", NUEVO);
    expect((await sql("select full_name, whatsapp_opt_in from patients where id <> 'x'"))).toEqual([{ full_name: "Pedro Pérez", whatsapp_opt_in: true }]);
    expect((await appts()).map((a) => new Date(a.starts_at).toISOString())).toEqual(["2027-01-05T13:00:00.000Z", "2027-01-05T14:00:00.000Z"]);
  });

  it("reprograma la cita propia; no toca la de otro número", async () => {
    const mine = await appt(await patient(), instant("2027-01-06", "09:00"));
    const other = await appt(await patient("p2", "Otro", "584120000000"), instant("2027-01-06", "11:00"));
    const t = setup([use("reschedule_appointment", { appointment_id: other, date: "2027-01-07", time: "10:00" }), (b) => {
      expect(lastResult(b).content).toContain("cita_no_encontrada");
      return use("reschedule_appointment", { appointment_id: mine, date: "2027-01-07", time: "10:00" });
    }]);
    await t.send("pásenme la cita al jueves a las 10");
    expect((await appts()).map((a) => new Date(a.starts_at).toISOString())).toEqual(["2027-01-06T15:00:00.000Z", "2027-01-07T14:00:00.000Z"]);
    expect((await replies())[0]).toContain("*reprogramada*");
  });

  it("cancela solo tras preguntar, avisa a la lista de espera y responde sin insistir", async () => {
    const id = await appt(await patient(), instant("2027-01-06", "09:00"), "Confirmada");
    await sql("insert into wa_waitlist (id, clinic_id, phone, desired_date) values ('w','c1','584120000000','2027-01-06')");
    const cancel = () => use("cancel_appointment", { appointment_id: id, confirmed_by_patient: true });
    const t = setup([cancel(), say("¿Confirma que desea cancelar su cita del miércoles a las 9?"), cancel()]);
    await t.send("quiero cancelar mi cita");
    expect((await appts())[0].status).toBe("Confirmada"); // aunque el modelo diga confirmed_by_patient
    await t.send("sí, por favor cancele");
    expect((await appts())[0].status).toBe("Cancelada");
    const last = (await replies()).at(-1)!;
    expect(last).toContain("*cancelada*");
    expect(last).not.toMatch(/reagend|🪪/);
    expect(await sql("select status from wa_waitlist")).toEqual([{ status: "offered" }]);
    // La memoria: el segundo turno llevó el primero.
    expect(t.bodies[2].messages.map((m: any) => m.role)).toEqual(["user", "assistant", "user"]);
  });

  it("anti-alucinación: montos fuera de la ficha y cambios no hechos se sustituyen y escalan", async () => {
    const t = setup([say("La ortodoncia cuesta $500."), say("Su cita ha quedado *confirmada*."), say("La consulta cuesta $30.")]);
    for (const m of ["precio ortodoncia?", "agéndeme", "precio consulta?"]) await t.send(m);
    const [a, b, c] = await replies();
    // Cada turno nuevo descarta la respuesta que seguía en cola, así que se lee del historial.
    const said = (await sql<{ content: string }>("select content from wa_ai_messages where role='assistant' order by id")).map((r) => r.content);
    expect(said[0]).toContain("recepción");
    expect(said[1]).toContain("recepción");
    expect(said[2]).toBe("La consulta cuesta $30.");
    expect([a, b, c].length).toBe(3);
    expect((await inbound()).map((r) => r.action)).toEqual(["ai_escalated", "ai_escalated", "ai_reply"]);
    expect(await appts()).toEqual([]);
    expect(isUngrounded("Son 45 dólares", "Consulta: $30")).toBe(true);
    expect(isUngrounded("Le esperamos a las 9:00", "")).toBe(false);
  });

  it("escalate_to_reception y get_clinic_info", async () => {
    const t = setup([use("get_clinic_info"), use("escalate_to_reception", { reason: "urgencia" }), new Error("red")]);
    await t.send("me duele muchísimo");
    expect(JSON.parse(lastResult(t.bodies[1]).content)).toMatchObject({ name: "Consultorio Prueba", address: "Av. Uno" });
    expect((await replies())[0]).toContain("recepción");
    expect(await inbound()).toEqual([{ action: "ai_escalated", needs_review: true }]);
  });

  it("lista de espera y, si luego falla la API, igual avisa", async () => {
    await patient();
    const t = setup([use("join_waitlist", { date: "2027-01-05" }), 529]);
    await t.send("anótenme en espera para mañana");
    expect(await sql("select status, patient_id from wa_waitlist")).toEqual([{ status: "waiting", patient_id: "p1" }]);
    expect((await replies())[0]).toContain("lista de espera");
  });

  it("máximo 5 rondas de herramientas", async () => {
    const t = setup(Array.from({ length: 8 }, () => use("get_patient_context")));
    await t.send("hola, una duda");
    expect(t.fetchMock).toHaveBeenCalledTimes(6);
    expect(await replies()).toEqual([]);
  });

  it("modo prueba: no toca la agenda", async () => {
    await sql("update wa_sessions set dry_run=true");
    await patient();
    const t = setup([use("book_appointment", { date: "2027-01-05", time: "09:00" })]);
    await t.send("cita mañana a las 9");
    expect(await appts()).toEqual([]);
    expect(await inbound()).toEqual([{ action: "sim_ai_booked", needs_review: true }]);
  });

  it("«1» tras la oferta: agenda aunque el patient_id venga mal y la hora sin cero; no se envía el texto intermedio", async () => {
    await patient();
    const book = use("book_appointment", { date: "2027-01-05", time: "9:00", patient_id: "Ana Prueba" });
    book.content.unshift({ type: "text", text: "Un momento mientras confirmo..." } as never);
    const t = setup([use("check_available_slots", { date_from: "2027-01-05" }), say("1. martes 05/01, 9:00 a. m."), book]);
    await t.send("una cita para mañana");
    await t.send("1");
    expect(await appts()).toMatchObject([{ status: "Confirmada", patient_id: "p1" }]);
    const reply = (await replies()).at(-1)!;
    expect(reply).toContain("Doc. V-****5678");
    expect(reply).not.toContain("momento");
    const context = t.bodies[2].system[1].text;
    expect(context).toContain('"patient_id":"p1"');
    expect(context).toContain("Últimos horarios consultados");
    expect(context).toContain("no salude de nuevo");
    expect(context).not.toContain("5678");
    expect(t.logs).toEqual([]);
  });

  it("el texto de una ronda con herramientas no llega al paciente ni se conserva; el fallo queda en el log sin datos", async () => {
    await patient();
    const book = use("book_appointment", { date: "2027-01-05", time: "09:00", full_name: "Luis Otro" });
    book.content.unshift({ type: "text", text: "Perfecto, agendaré su cita." } as never);
    const t = setup([book, say("Recepción le contactará.")]);
    await t.send("cita para mi hijo");
    expect(await replies()).toEqual(["Recepción le contactará."]);
    expect(t.bodies[1].messages.at(-2).content.map((b: any) => b.type)).toEqual(["tool_use"]);
    expect(t.logs).toEqual([["ai_tool_error", { clinic: "c1", tool: "book_appointment", error: "otra_persona" }]]);
    expect(await inbound()).toEqual([{ action: "ai_escalated", needs_review: true }]);
    expect(await appts()).toEqual([]);
  });

  it("saludo por hora de Caracas en el primer mensaje y trato de usted", async () => {
    await patient();
    const t = setup([say("¿Deseas agendar? ¿Te interesa? Tu cita.")]);
    await t.send("hola, una consulta");
    expect(t.bodies[0].system[1].text).toContain("«Buenos días, Sra. Ana Prueba.»");
    expect(await replies()).toEqual(["¿Desea agendar? ¿Le interesa? Su cita."]);
    expect(greeting(new Date("2027-01-04T20:00:00Z"), { patients: [] })).toBe("Buenas tardes.");
    expect(greeting(new Date("2027-01-05T00:00:00Z"), { patients: [{ name: "Luis Mora", sex: "M" }] })).toBe("Buenas noches, Sr. Luis Mora.");
    expect(polish("Su cita es el martes. Un momento mientras confirmo...\n\nTome té.")).toBe("Su cita es el martes. \n\nTome té.");
  });

  it("normaliza las horas que escribe el modelo", () => {
    const ok: [string, string][] = [
      ["8:00", "08:00"], ["08:00:00", "08:00"], ["8", "08:00"], ["14:30", "14:30"], ["8 am", "08:00"], ["8:00 a. m.", "08:00"],
      ["8:00\u00a0a.\u202fm.", "08:00"], ["2:00 p. m.", "14:00"], ["2:15PM", "14:15"], ["12 a. m.", "00:00"], ["12:00 p.m.", "12:00"],
    ];
    for (const [input, expected] of ok) expect(normalizeTime(input), input).toBe(expected);
    for (const input of ["", "25", "24:00", "8:60", "8:0", "13 pm", "0 am", "08:00:30", "12 m", "a las 8", "8 o 9", 8]) expect(normalizeTime(input), String(input)).toBeNull();
  });

  it("normaliza las fechas que escribe el modelo", () => {
    for (const input of ["2027-01-05", "05/01", "5/1", "05/01/2027", "05-01-2027"]) expect(normalizeDate(input, NOW), input).toBe("2027-01-05");
    // Año de Caracas: a las 02:00 UTC del 1 de enero allá todavía es 31 de diciembre.
    expect(normalizeDate("31/12", new Date("2027-01-01T02:00:00Z"))).toBe("2026-12-31");
    for (const input of ["31/02", "2027-02-30", "05/13", "05-01", "05/01/27", "mañana", "lunes"]) expect(normalizeDate(input, NOW), input).toBeNull();
  });

  it("sin año toma la próxima ocurrencia, cruzando el fin de año", () => {
    const now = new Date("2026-12-26T14:00:00Z");
    expect(normalizeDate("05/01", now)).toBe("2027-01-05");
    expect(normalizeDate("28/12", now)).toBe("2026-12-28");
    expect(normalizeDate("26/12", now)).toBe("2026-12-26");
    expect(normalizeDate("05/01/2026", now)).toBe("2026-01-05");
    expect(normalizeDate("31/02", now)).toBeNull();
  });

  it("las herramientas aceptan esos formatos y sin año una fecha pasada queda fuera de rango", async () => {
    await patient();
    const c = { q: sql, clinicId: "c1", phone: ANA, dry: false, now: NOW };
    const state = (): TurnState => ({ receipts: [], done: [], escalated: false, booked: false, appointmentId: null, askedCancel: false });
    const found = state();
    await runTool(c, found, "check_available_slots", { date_from: "05/01", date_to: "05-01-2027" });
    expect(found.offered?.[0].date).toBe("2027-01-05");
    await runTool(c, state(), "book_appointment", { patient_id: "p1", date: "05/01", time: "8:00 a. m." });
    const [booked] = await appts();
    expect(new Date(booked.starts_at).getTime()).toBe(instant("2027-01-05", "08:00"));
    const [{ id }] = await sql<{ id: string }>("select id from appointments");
    await runTool(c, state(), "reschedule_appointment", { appointment_id: id, date: "06/01/2027", time: "2 p. m." });
    expect(new Date((await appts())[0].starts_at).getTime()).toBe(instant("2027-01-06", "14:00"));
    await expect(runTool(c, state(), "join_waitlist", { date: "03/01" })).rejects.toThrow("fecha_fuera_de_rango");
  });

  it("el trato de usted no altera nombres propios ni palabras correctas", () => {
    expect(polish("Te esperamos en *Tu Sonrisa*. Su cita está lista.", ["Tu Sonrisa"])).toBe("Le esperamos en *Tu Sonrisa*. Su cita está lista.");
    expect(polish("Tome te\u0301 sin azúcar antes de su cita.")).toBe("Tome te\u0301 sin azúcar antes de su cita.");
    const now = new Date("2027-01-04T14:00:00Z");
    expect(greeting(now, { patients: [{ name: "Ana Prueba", sex: null }] })).toBe("Buenos días, Ana Prueba.");
    expect(greeting(now, { patients: [{ name: "Ana Prueba", sex: "F" }, { name: "Luis Mora", sex: "M" }] })).toBe("Buenos días.");
  });

  async function said(minutesAgo: number, user = "una consulta", reply = "Con mucho gusto.") {
    const at = new Date(NOW.getTime() - minutesAgo * 60_000).toISOString();
    await sql("insert into wa_ai_messages (clinic_id, phone, role, content, created_at) values ('c1',$1,'user',$2,$4), ('c1',$1,'assistant',$3,$4)", [ANA, user, reply, at]);
  }

  it("shouldGreet: sin historial, tras más de 30 minutos o si el paciente saluda", () => {
    const ago = (min: number) => NOW.getTime() - min * 60_000;
    expect(shouldGreet(0, NOW, "una consulta")).toBe(true);
    expect(shouldGreet(ago(31), NOW, "una consulta")).toBe(true);
    expect(shouldGreet(ago(30), NOW, "una consulta")).toBe(false);
    for (const text of ["Hola, una consulta", "¡Buenos días!", "buenas tardes", "Buenas noches doctora", "buenas", "Saludos", "¿Qué tal?"]) {
      expect(shouldGreet(ago(1), NOW, text), text).toBe(true);
    }
    for (const text of ["bueno, está bien", "1", "quiero una cita, hola"]) expect(shouldGreet(ago(1), NOW, text), text).toBe(false);
  });

  it.each([[10, "una consulta", false], [10, "Hola, otra consulta", true], [45, "una consulta", true], [180, "una consulta", true]] as const)(
    "último mensaje hace %i min y «%s»: saluda=%s", async (minutes, text, greets) => {
      await patient();
      await said(minutes);
      const t = setup([say("Con mucho gusto.")]);
      await t.send(text);
      const context = t.bodies[0].system[1].text;
      expect(context.includes("«Buenos días, Sra. Ana Prueba.»")).toBe(greets);
      expect(context.includes("no salude de nuevo")).toBe(!greets);
    });

  it("sin paciente registrado el saludo lleva el nombre del consultorio", async () => {
    const t = setup([say("Con mucho gusto.")]);
    await t.send("una consulta", NUEVO);
    expect(t.bodies[0].system[1].text).toContain("«Buenos días. Le saluda *Consultorio Prueba*.»");
  });

  it("el historial que ve el modelo se limita a 2 horas", async () => {
    await said(180, "mensaje viejo", "respuesta vieja");
    await said(119, "mensaje reciente", "respuesta reciente");
    const t = setup([say("Con mucho gusto.")]);
    await t.send("otra consulta");
    expect(t.bodies[0].messages.map((m: any) => m.content)).toEqual(["mensaje reciente", "respuesta reciente", "otra consulta"]);
  });

  it("corrige los enclíticos tuteados sin tocar otras palabras", () => {
    const verbs = ["ayudar", "agendar", "confirmar", "avisar", "recordar", "dar", "atender", "escribir", "enviar", "ofrecer", "consultar",
      "reprogramar", "cancelar", "esperar", "verificar", "buscar", "indicar", "contactar"];
    for (const v of verbs) expect(polish(`Puedo ${v}te.`), v).toBe(`Puedo ${v}le.`);
    expect(polish("Ayudarte es un gusto")).toBe("Ayudarle es un gusto");
    expect(polish("Parte del arte: quedarte, Darteaga.")).toBe("Parte del arte: quedarte, Darteaga.");
  });

  it("un mensaje repetido no se procesa dos veces", async () => {
    const t = setup([say("Con mucho gusto.")]);
    await t.send("hola, buenos días", ANA, "dup");
    expect(await t.send("hola, buenos días", ANA, "dup")).toMatchObject({ duplicate: true });
    expect(t.fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("ajustes: saludo, negrita, cancelación, mismo horario y pausa manual", () => {
  const state = (extra: Partial<TurnState> = {}): TurnState => ({ receipts: [], done: [], escalated: false, booked: false, appointmentId: null, askedCancel: false, ...extra });
  const ctx = () => ({ q: sql, clinicId: "c1", phone: ANA, dry: false, now: NOW });
  const current = instant("2027-01-06", "09:00");

  it("polish convierte **texto** en *texto*", () => {
    expect(polish("Su cita quedó **cancelada** el **martes, 05/01**. *Clínica*")).toBe("Su cita quedó *cancelada* el *martes, 05/01*. *Clínica*");
    expect(polish("**Tu Sonrisa** te espera.", ["Tu Sonrisa"])).toBe("*Tu Sonrisa* le espera.");
  });

  it("un cambio no hecho se detecta también en negrita", () => {
    for (const t of ["Su cita ha quedado *confirmada*.", "Quedó *agendada*.", "He *cancelado* su cita."]) expect(isUngrounded(t, ""), t).toBe(true);
  });

  it("el prompt pide negrita simple, ofrecer reprogramar y excluir la cita actual", () => {
    expect(SYSTEM_PROMPT).toContain("*un solo asterisco* (nunca **)");
    expect(SYSTEM_PROMPT).toContain("o prefiere *reprogramar* para otro día?");
    expect(SYSTEM_PROMPT).toContain("exclude_appointment_id");
  });

  it.each([["exclude_appointment_id"], ["appointment_id"], ["contexto"]])("no ofrece el horario actual (%s)", async (how) => {
    const id = await appt(await patient(), current);
    for (const range of [{ date_from: "2027-01-06" }, { date_from: "2027-01-06", date_to: "2027-01-07" }, {}]) {
      const s = state(how === "contexto" ? { rescheduling: id } : {});
      await runTool(ctx(), s, "check_available_slots", { ...range, ...(how === "contexto" ? {} : { [how]: id }) });
      expect(s.offered!.length).toBeGreaterThan(0);
      expect(s.offered!.some((o) => instant(o.date, o.time) === current)).toBe(false);
    }
  });

  it("reschedule_appointment rechaza mismo_horario sin tocar la agenda", async () => {
    const id = await appt(await patient(), current);
    const s = state();
    await expect(runTool(ctx(), s, "reschedule_appointment", { appointment_id: id, date: "2027-01-06", time: "09:00" })).rejects.toThrow("mismo_horario");
    expect(s.receipts).toEqual([]);
    expect(new Date((await appts())[0].starts_at).getTime()).toBe(current);
  });

  it("la pausa por intervención manual dura 30 minutos", async () => {
    expect(MANUAL_MS).toBe(30 * 60_000);
    await store.registerManual("c1", "MANUAL2", ANA, new Date());
    const t = setup([say("Con mucho gusto.")]);
    await sql("update wa_inbound set received_at=$1", [new Date(NOW.getTime() - 29 * 60_000).toISOString()]);
    await t.send("una consulta");
    expect(t.fetchMock).not.toHaveBeenCalled();
    await sql("update wa_inbound set received_at=$1", [new Date(NOW.getTime() - 31 * 60_000).toISOString()]);
    await t.send("otra consulta");
    expect(t.fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("enrutamiento y fallback determinista", () => {
  async function reminder(appointmentId: string, patientId: string) {
    await sql(`insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, transport, status, sent_at)
      select 'r1','c1',$1,$2,'r24',$3,starts_at,'wa_web_r24','baileys','sent',$4 from appointments where id=$1`, [appointmentId, patientId, ANA, new Date(NOW.getTime() - 60_000).toISOString()]);
  }
  it("teclas exactas con espera activa van por script, sin llamar a la API", async () => {
    const p = await patient(); await reminder(await appt(p, instant("2027-01-05", "09:00")), p);
    const t = setup([]);
    await t.send("1");
    expect(t.fetchMock).not.toHaveBeenCalled();
    expect((await appts())[0].status).toBe("Confirmada");
    expect([" SI ", "no", "3", "0"].every(isScriptKey)).toBe(true);
    expect(isScriptKey("si, pero a otra hora")).toBe(false);
  });
  it("sin espera activa, o si lo último lo dijo la IA, la tecla va a la IA", async () => {
    const p = await patient(); await reminder(await appt(p, instant("2027-01-05", "09:00")), p);
    const t = setup([say("¿Cuál prefiere? 1) mañana 2) tarde"), say("Perfecto.")]);
    vi.setSystemTime(new Date(NOW.getTime() + 1000));
    await t.send("qué horarios hay");
    await sql("update wa_ai_messages set created_at = $1", [new Date(NOW.getTime() + 1000).toISOString()]);
    await t.send("1");
    expect(t.fetchMock).toHaveBeenCalledTimes(2);
    expect((await appts())[0].status).toBe("Pendiente");
  });
  it("BAJA nunca llega a la IA y borra la memoria", async () => {
    await patient();
    const t = setup([say("Hola.")]);
    await t.send("una consulta");
    expect(await t.send("BAJA")).toMatchObject({ optedOut: true });
    expect(t.fetchMock).toHaveBeenCalledTimes(1);
    expect(await sql("select 1 from wa_ai_messages")).toEqual([]);
  });
  it("recepción escribiendo a mano frena a la IA, incluso sin recordatorio previo", async () => {
    await store.registerManual("c1", "MANUAL1", ANA, new Date());
    const t = setup([]);
    await t.send("gracias doctora, una consulta");
    expect(t.fetchMock).not.toHaveBeenCalled();
  });
  it.each([["sin clave", "", []], ["timeout", "k", [new DOMException("timeout", "TimeoutError")]], ["HTTP 500", "k", [500]]] as [string, string, Step[]][])(
    "%s: cae al flujo determinista", async (_n, key, steps) => {
      await patient();
      const t = setup(steps, key);
      expect(await t.send("necesito una cita para mañana")).toMatchObject({ duplicate: false });
      expect(await replies()).toEqual([]);
      expect(await sql("select kind from wa_outbound")).toEqual([{ kind: "booking_slots" }]);
    });
  it("ai_enabled=false y límite diario", async () => {
    await sql("update wa_sessions set ai_daily_limit=1");
    const t = setup([say("Hola.")]);
    await t.send("una consulta");
    await t.send("otra consulta");
    expect(t.fetchMock).toHaveBeenCalledTimes(1);
    expect(await sql("select turns from wa_ai_usage")).toEqual([{ turns: 1 }]);
    await sql("update wa_sessions set ai_daily_limit=300, ai_enabled=false");
    await t.send("tercera consulta");
    expect(t.fetchMock).toHaveBeenCalledTimes(1);
  });
  it("la respuesta de la IA sale de inmediato, aun fuera de la ventana de recordatorios", async () => {
    vi.setSystemTime(new Date("2027-01-05T03:00:00Z")); // 23:00 en Caracas
    const t = setup([say("Con mucho gusto.")]);
    await t.send("buenas noches, una consulta");
    const sender = new FakeSender(); sender.connected.add("c1");
    const sleep = vi.fn(async () => {});
    const deps: Deps = { store, sender, now: () => new Date(), sleep, random: () => 0.5, log: () => {} };
    expect((await runInteractive("c1", ANA, deps, { minMs: 800, maxMs: 1600 })).sent).toBe(1);
    expect(sender.sent.map((m) => m.text)).toEqual(["Con mucho gusto."]);
    expect(sleep).not.toHaveBeenCalled();
  });
  it("configuración por defecto", () => {
    expect(loadConfig({})).toMatchObject({ anthropicApiKey: "", waAiModel: "claude-haiku-4-5-20251001", waAiTimeoutMs: 12_000, composingMinMs: 800, composingMaxMs: 1600 });
  });
});

describe("sedes", () => {
  const branch = (id: string, name: string, extra: { def?: boolean; active?: boolean; clinic?: string } = {}) =>
    sql("insert into clinic_branches (id, clinic_id, name, address, is_default, is_active) values ($1,$2,$3,$4,$5,$6)",
      [id, extra.clinic ?? "c1", name, `Av. ${name}`, extra.def ?? false, extra.active ?? true]);
  const two = async () => { await branch("s1", "Centro", { def: true }); await branch("s2", "Este"); };
  const ctx = () => ({ q: sql as never, clinicId: "c1", phone: ANA, dry: false, now: NOW });
  const state = (): TurnState => ({ receipts: [], done: [], escalated: false, booked: false, appointmentId: null, askedCancel: false });
  const rows = () => sql<{ branch_id: string | null; starts_at: Date }>("select branch_id, starts_at from appointments order by starts_at");
  const book = { patient_id: "p1", date: "2027-01-05", time: "09:00" };
  const withBranch = async (branchId: string) => {
    const id = await appt(await patient(), instant("2027-01-06", "09:00"));
    await sql("update appointments set branch_id=$2 where id=$1", [id, branchId]);
    return id;
  };

  it("sin sedes: el contexto no las menciona y agenda como siempre", async () => {
    await patient();
    const t = setup([use("book_appointment", book)]);
    await t.send("quiero cita mañana a las 9");
    expect(t.bodies[0].system[1].text).not.toContain("Sedes activas");
    expect(await rows()).toMatchObject([{ branch_id: null }]);
    expect((await replies())[0]).not.toContain("📍");
  });

  it("una sola sede activa: se asigna sola y sale en el comprobante", async () => {
    await patient();
    await branch("s1", "Centro");
    await branch("s9", "Vieja", { active: false });
    const s = state();
    await runTool(ctx(), s, "book_appointment", book);
    expect(await rows()).toMatchObject([{ branch_id: "s1" }]);
    expect(s.receipts[0]).toContain("📍 *Sede Centro*\nAv. Centro");
  });

  it("dos o más: van en el prompt y book_appointment exige elegir una activa del consultorio", async () => {
    await patient();
    await two();
    await branch("s9", "Vieja", { active: false });
    await sql("insert into clinics (id, name) values ('c2','Ajeno') on conflict do nothing");
    await branch("ajena", "Ajena", { clinic: "c2" });
    const t = setup([use("book_appointment", book), (b) => {
      expect(lastResult(b)).toMatchObject({ is_error: true });
      expect(lastResult(b).content).toContain("falta_sede");
      return say("¿En cuál sede prefiere atenderse?");
    }]);
    await t.send("quiero cita mañana a las 9");
    expect(t.bodies[0].system[1].text).toContain('Sedes activas: [{"id":"s1","name":"Centro","address":"Av. Centro"},{"id":"s2"');
    expect(t.bodies[0].system[1].text).not.toContain("Vieja");
    expect(await rows()).toEqual([]);
    for (const id of ["s9", "ajena"]) await expect(runTool(ctx(), state(), "book_appointment", { ...book, branch_id: id })).rejects.toThrow("sede_no_valida");
    const s = state();
    await runTool(ctx(), s, "book_appointment", { ...book, branch_id: "s2" });
    expect(await rows()).toMatchObject([{ branch_id: "s2" }]);
    expect(s.receipts[0]).toContain("*Sede Este*");
    expect(await runTool(ctx(), state(), "get_patient_context", {})).toMatchObject({
      patients: [{ appointments: [{ branch_name: "Este", branch_address: "Av. Este" }] }],
    });
  });

  it("reschedule_appointment conserva la sede o la cambia, incluso sin cambiar la hora", async () => {
    await two();
    const id = await withBranch("s2");
    const s = state();
    await runTool(ctx(), s, "reschedule_appointment", { appointment_id: id, date: "2027-01-07", time: "10:00" });
    expect(await rows()).toMatchObject([{ branch_id: "s2" }]);
    expect(s.receipts[0]).toContain("*Sede Este*");
    await expect(runTool(ctx(), state(), "reschedule_appointment", { appointment_id: id, date: "2027-01-07", time: "10:00", branch_id: "s2" })).rejects.toThrow("mismo_horario");
    const changed = state();
    await runTool(ctx(), changed, "reschedule_appointment", { appointment_id: id, date: "2027-01-07", time: "10:00", branch_id: "s1" });
    expect(await rows()).toMatchObject([{ branch_id: "s1" }]);
    expect(changed.receipts[0]).toContain("*Sede Centro*");
  });

  it("el recordatorio y el comprobante en cola llevan la sede de la cita", async () => {
    await two();
    const id = await withBranch("s2");
    for (const kind of ["r24", "booking_confirmed"]) {
      await sql("delete from wa_outbound");
      await sql(`insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, transport, payload, next_attempt_at)
        select $1, clinic_id, id, patient_id, $2, $3, starts_at, 't', 'baileys', jsonb_build_object('startsAt', starts_at), $5::timestamptz from appointments where id=$4`,
        [randomUUID(), kind, ANA, id, NOW.toISOString()]);
      if (kind === "booking_confirmed") await sql("update appointments set status='Confirmada' where id=$1", [id]);
      const job = await store.claimNext("c1", NOW);
      expect(buildText(job!, NOW), kind).toContain("📍 *Sede Este*\nAv. Este");
    }
  });
});
