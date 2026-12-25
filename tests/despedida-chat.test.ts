/** «Ya lo vi, gracias» cierra la conversación con el texto fijo; y el pasaporte admite letras. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { parsePatient } from "@/lib/patients";
import { createTicket, sendMessage } from "@/lib/support/chat";
import { opcionesDe } from "@/lib/support/forma";
import { agradeceOConfirma, yaLoTiene } from "@/lib/support/preguntas";

const crear = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/sdk", () => ({ default: class { static APIError = class extends Error {}; messages = { create: crear }; } }));
const dice = (entrada: string, pasos: string[] = [], pregunta = "") =>
  crear.mockResolvedValue({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ entrada, pasos, pregunta, escalar: false }) }] });

const SI = [
  "Si ya lo vi gracias", "sí, ya lo vi, gracias", "ya lo vi", "ya la vi", "ya pude", "ya pude verlo", "ya lo encontré", "ya entendí", "ah ok ya entendí", "sí, gracias",
  "perfecto, era eso", "era eso", "eso era, gracias", "ya me salió", "ya me apareció", "listo, ya lo pude hacer", "ok ya lo logré", "genial, gracias", "muchas gracias por la ayuda",
  "gracias por la explicación", "vale, me quedó claro", "excelente, muy amable, gracias",
];
const NO = [
  "gracias, pero sigue igual", "ya lo vi y no me deja", "gracias, ¿y cómo cobro?", "ya pude entrar pero no guarda", "gracias y como cobro", "ya lo vi, ahora falla la agenda",
  "no gracias", "sí", "ok", "ya", "bien", "no lo veo", "ya lo intenté", "¿ya lo viste?", "gracias, quiero anular un cobro", "ya lo vi pero sale un error", "todavía no lo veo, gracias",
];

let user: User;
let chat = "";
const decir = (texto: string) => sendMessage(user, chat || null, texto).then((r) => ((chat = r.chatId), r.respuesta));
const FIJO = /^¡(Qué bueno que ya quedó|Con gusto), Dr\. Carlos! ¿Te ayudo con algo más\?$/;

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  await setupClinic("Consultorio Adiós", "", { fullName: "Dr. Carlos Prueba", username: "adios", password: "clave-de-prueba-1" });
  user = (await userBySession(await login("adios", "clave-de-prueba-1")))!;
}, 60_000);
beforeEach(async () => {
  await sql("delete from support_messages");
  await sql("delete from support_tickets");
  await sql("delete from support_chats");
  chat = "";
  process.env.SUPPORT_AI_ENABLED = "true";
  process.env.ANTHROPIC_API_KEY = "clave-ficticia";
  crear.mockReset();
  dice("Vamos a verlo.", ["En «Caja», toca el cobro."], "¿Lo ves?");
});
afterAll(async () => {
  delete process.env.SUPPORT_AI_ENABLED;
  delete process.env.ANTHROPIC_API_KEY;
  await closeDb();
});

describe("reconocer que ya lo tiene", () => {
  it.each(SI)("sí: «%s»", (t) => expect(yaLoTiene(t)).toBe(true));
  it.each(NO)("no: «%s»", (t) => {
    expect(yaLoTiene(t)).toBe(false);
    if (!["sí", "ok", "ya", "bien"].includes(t)) expect(agradeceOConfirma(t)).toBe(false);
  });
});

describe("despedida", () => {
  it("la frase de Xavier: texto fijo con nombre y botones, sin IA; y «eso es todo» se despide", async () => {
    await decir("¿dónde veo los pagos?");
    crear.mockClear();
    const r = await decir("Si ya lo vi gracias");
    expect(r).toMatch(FIJO);
    expect(opcionesDe(r)).toEqual(["No, eso es todo", "Sí, otra cosa"]);
    expect(crear).not.toHaveBeenCalled();
    expect(await decir("No, eso es todo")).toMatch(/^Listo\. Gracias por escribirnos, Dr\. Carlos\./);
  });

  it("con solicitud abierta se pregunta si se cierra; no se cierra sola", async () => {
    await decir("no me guarda el cobro");
    await createTicket(user, { chatId: chat, categoria: "otro", resumen: "No guarda el cobro" });
    expect(await decir("ya lo vi, gracias")).toMatch(/¿Cierro tu solicitud n\.º [\w-]+\?$/);
    expect((await sql<{ status: string }>("select status from support_tickets"))[0].status).toBe("abierto");
  });

  it("red de seguridad: frase suelta de la IA ante un agradecimiento", async () => {
    await decir("¿dónde veo los pagos?");
    dice("Me alegra que lo hayas visto.");
    expect(await decir("gracias, lo tendré presente")).toMatch(FIJO);
  });

  it.each([
    ["gracias, lo tendré presente", "Entra en «Caja» y abre el cobro."],
    ["gracias, lo tendré presente", "¿Algo más de la caja que no veas?"],
    ["gracias, quiero anular un cobro", "Eso lo hace el odontólogo."],
    ["ya lo vi y no me deja", "Vamos a revisarlo."],
  ])("la red no toca «%s» si la IA dice «%s»", async (texto, ia) => {
    await decir("¿dónde veo los pagos?");
    dice(ia);
    expect(await decir(texto)).not.toMatch(FIJO);
  });
});

describe("documento del paciente", () => {
  const base = { full_name: "Paciente Inventado" };
  it("el pasaporte admite letras; la cédula no", () => {
    expect(parsePatient({ ...base, id_type: "P", id_number: "ab 123-456" })).toMatchObject({ id_type: "P", id_number: "AB123456" });
    expect(() => parsePatient({ ...base, id_type: "V", id_number: "AB123456" })).toThrow("La cédula debe tener entre 5 y 9 números.");
  });
});
