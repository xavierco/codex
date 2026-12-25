/** El chat de soporte saluda al volver y contesta a un «hola», sin tocar ninguna solicitud. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { createTicket, nuevaAlAbrir, sendMessage, solicitudAbierta } from "@/lib/support/chat";
import { esSaludo, saludoCordial, soloSaluda } from "@/lib/support/forma";
import { SEGUIMOS_CUENTA } from "@/lib/support/textos";

const crear = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/sdk", () => ({ default: class { static APIError = class extends Error {}; messages = { create: crear }; } }));

const SALUDO = "(Buenos días|Buenas tardes|Buenas noches)";
const SEGUIR = "Tu solicitud n\\.º [\\w-]+ sigue abierta\\. ¿Seguimos con eso o necesitas otra cosa\\?";
let user: User;
let chat = "";
const decir = (texto: string, yaSaludado = false) => sendMessage(user, chat || null, texto, {}, yaSaludado).then((r) => ((chat = r.chatId), r));
const envejecer = async (minutos: number) => {
  await sql("update support_messages set created_at = created_at - make_interval(mins => $1)", [minutos]);
  user = { ...user, ingreso: new Date(new Date(user.ingreso!).getTime() - minutos * 60_000) };
};
/** Todo lo que no debe moverse por un saludo. */
const foto = async () => JSON.stringify([
  await sql("select * from support_tickets order by id"),
  await sql("select * from support_avisos order by message_id, paso"),
]);
const abrirSolicitud = () => createTicket(user, { chatId: chat, categoria: "otro", resumen: "No guarda el cobro" });

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  await setupClinic("Consultorio Hola", "", { fullName: "Dr. Carlos Prueba", username: "hola", password: "clave-de-prueba-1" });
  user = (await userBySession(await login("hola", "clave-de-prueba-1")))!;
}, 60_000);
beforeEach(async () => {
  await sql("delete from support_avisos");
  await sql("delete from support_messages");
  await sql("delete from support_tickets");
  await sql("delete from support_chats");
  chat = "";
  process.env.SUPPORT_AI_ENABLED = "true";
  process.env.ANTHROPIC_API_KEY = "clave-ficticia";
  crear.mockReset();
  crear.mockResolvedValue({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ entrada: "Vamos a revisarlo.", pasos: ["En «Caja», toca el cobro."], pregunta: "¿Qué ves?", escalar: false }) }] });
});
afterAll(async () => {
  delete process.env.SUPPORT_AI_ENABLED;
  delete process.env.ANTHROPIC_API_KEY;
  await closeDb();
});

describe("reconocer un saludo", () => {
  it.each(["hola", "Hola!! 👋", "¡Holaaa!", "buenas", "Buenas noches", "buen día", "Hola, buenas tardes", "hola, ¿cómo estás?", "buenos días doctora"])("«%s» solo saluda", (t) => expect(soloSaluda(t)).toBe(true));
  it.each(["hola, no me guarda el cobro", "buenas noches, ¿cómo cargo un gasto?", "hola 123"])("«%s» saluda y cuenta algo", (t) => {
    expect(esSaludo(t)).toBe(true);
    expect(soloSaluda(t)).toBe(false);
  });
  it.each(["no me guarda el cobro", "sí", "gracias"])("«%s» no saluda", (t) => expect(soloSaluda(t)).toBe(false));
  it("el texto al volver, con y sin solicitud", () => {
    const noche = new Date("2026-12-24T23:30:00Z");
    expect(saludoCordial("Dr. Carlos", noche, "12")).toBe("Buenas noches, Dr. Carlos 👋 Qué gusto verte de nuevo. Tu solicitud n.º 12 sigue abierta. ¿Seguimos con eso o necesitas otra cosa?");
    expect(saludoCordial("Dr. Carlos", noche)).toBe("Buenas noches, Dr. Carlos 👋 Qué gusto verte de nuevo. ¿En qué te ayudo hoy?");
  });
});

describe("al abrir tras una pausa", () => {
  it("también saluda con una solicitud abierta, y la nombra; sin pausa no", async () => {
    await decir("no me guarda el cobro");
    const { numero } = await abrirSolicitud();
    expect(await nuevaAlAbrir(user, chat)).toBe(false);
    await envejecer(31);
    const antes = await foto();
    expect(await nuevaAlAbrir(user, chat)).toBe(true);
    expect(await solicitudAbierta(user)).toBe(numero);
    expect(await foto()).toBe(antes);
  });
});

describe("solo saluda", () => {
  it("sin solicitud: saludo con nombre, sin IA; en el historial queda sin el nombre", async () => {
    await decir("¿cómo agendo una cita?");
    await envejecer(31);
    crear.mockClear();
    const r = await decir("Hola");
    expect(r.respuesta).toMatch(new RegExp(`^${SALUDO}, Dr\\. Carlos 👋 Qué gusto verte de nuevo\\. ¿En qué te ayudo hoy\\?$`));
    expect(r).toMatchObject({ nueva: true, conSaludo: true });
    expect(crear).not.toHaveBeenCalled();
    expect((await sql<{ body: string }>("select body from support_messages where role='ayuda' order by created_at desc limit 1"))[0].body).not.toContain("Carlos");
    expect((await decir("hola")).respuesta).toBe("¿En qué te ayudo hoy?"); // no dos saludos seguidos
  });

  it("si la pantalla acaba de saludar, o está la bienvenida, contesta solo la pregunta", async () => {
    expect((await decir("hola")).respuesta).toBe("¿En qué te ayudo hoy?");
    await envejecer(31);
    expect((await decir("buenas", true)).respuesta).toBe("¿En qué te ayudo hoy?");
  });

  it("con solicitud: la nombra y no la toca, ni crea otra, ni avisa", async () => {
    await decir("no me guarda el cobro");
    await abrirSolicitud();
    await envejecer(31);
    const antes = await foto();
    crear.mockClear();
    expect((await decir("Hola")).respuesta).toMatch(new RegExp(`^${SALUDO}, Dr\\. Carlos 👋 Qué gusto verte de nuevo\\. ${SEGUIR}$`));
    expect((await decir("buenas noches")).respuesta).toMatch(new RegExp(`^${SEGUIR}$`));
    expect(await foto()).toBe(antes);
    expect(crear).not.toHaveBeenCalled();
  });

  it("no cuenta como respuesta a lo que preguntó soporte; lo que conteste después sí", async () => {
    await decir("no me guarda el cobro");
    const { id } = await abrirSolicitud();
    await sql("update support_tickets set status='espera_cliente' where id=$1", [id]);
    await sql("insert into support_messages (id, chat_id, role, body, ticket_id) values ('sm-q',$1,'equipo','¿Qué navegador usas?',$2)", [chat, id]);
    const antes = await foto();
    await decir("hola");
    expect(await foto()).toBe(antes);
    delete process.env.SUPPORT_AI_ENABLED;
    await decir("uso Chrome en el teléfono");
    const [t] = await sql<{ status: string; summary: string }>("select status, summary from support_tickets");
    expect(t.status).toBe("abierto");
    expect(t.summary).toContain("Respuesta: uso Chrome en el teléfono");
    expect(t.summary).not.toContain("hola");
  });

  it.each([false, true])("un «sí» tras el saludo no cierra lo que estaba preguntado (saludo de la pantalla: %s)", async (pantalla) => {
    await decir("no me guarda el cobro");
    await abrirSolicitud();
    expect((await decir("ya funcionó")).respuesta).toContain("¿Cierro tu solicitud");
    await envejecer(31);
    if (!pantalla) await decir("hola");
    expect((await decir("sí, seguimos", pantalla)).respuesta).toBe(SEGUIMOS_CUENTA);
    expect((await sql<{ status: string }>("select status from support_tickets"))[0].status).toBe("abierto");
    await decir("también falla al imprimir el cobro");
    expect((await sql<{ summary: string }>("select summary from support_tickets"))[0].summary).toContain("también falla al imprimir el cobro");
  });
});

describe("saluda y cuenta algo", () => {
  it("saludo corto y la respuesta normal; en el historial, sin el saludo", async () => {
    await decir("¿cómo agendo una cita?");
    await envejecer(31);
    const r = await decir("hola, no me guarda el cobro");
    expect(r.respuesta).toMatch(new RegExp(`^${SALUDO}, Dr\\. Carlos\\.\\nVamos a revisarlo\\.`));
    expect(r.conSaludo).toBe(true);
    expect((await sql<{ body: string }>("select body from support_messages where role='ayuda' order by created_at desc limit 1"))[0].body.startsWith("Vamos a revisarlo.")).toBe(true);
  });
  it("no se antepone si la pantalla ya saludó ni a una pregunta de cierre", async () => {
    await decir("no me guarda el cobro");
    expect((await decir("hola, sigue sin guardar el gasto de hoy", true)).conSaludo).toBeUndefined();
    await abrirSolicitud();
    const r = await decir("hola, ya funcionó");
    expect(r.respuesta).toMatch(/^¡Qué bueno que ya quedó/);
    expect(r.conSaludo).toBeUndefined();
  });
});
