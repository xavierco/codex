import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { preguntarIA, preguntarIngreso } from "@/lib/support/ai";
import { avisoTicket, createTicket, sendMessage } from "@/lib/support/chat";
import { buscarRespuesta, KB } from "@/lib/support/kb";
import { kbIngreso } from "@/lib/support/kb-ingreso";

vi.mock("server-only", () => ({}));
const crear = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error {
    status = 500;
  }
  return { default: class { static APIError = APIError; messages = { create: crear }; } };
});
const simulada = (json: unknown) => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(json) }] });

const XAVIER = "Hola tengo problemas con calendario no carga los paciente";
let dentist: User;
const tickets = () => sql<{ id: string; numero: string; chat_id: string; summary: string; status: string }>("select id, numero, chat_id, summary, status from support_tickets order by created_at");
const conversacion = async (texto = "no abre la caja") => (await sendMessage(dentist, null, texto)).chatId;

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  delete process.env.SUPPORT_AI_ENABLED;
  await setupClinic("Consultorio Ronda 3", "J-3", { fullName: "Dra Tres", username: "dra-tres", password: "clave-de-prueba-1" });
  dentist = (await userBySession(await login("dra-tres", "clave-de-prueba-1")))!;
}, 60_000);
beforeEach(async () => {
  await sql("delete from support_tickets");
  await sql("delete from support_chats");
});
afterAll(async () => {
  delete process.env.SUPPORT_AI_ENABLED;
  delete process.env.ANTHROPIC_API_KEY;
  await closeDb();
});

describe("una sola solicitud abierta por conversación", () => {
  it("la segunda vez suma lo nuevo y repite el número", async () => {
    const chatId = await conversacion();
    const uno = await createTicket(dentist, { chatId, categoria: "error", resumen: "la caja no abre" });
    const dos = await createTicket(dentist, { chatId, categoria: "otro", resumen: "tampoco guarda el cobro" });
    expect(uno.existente).toBe(false);
    expect(uno.texto).toBe(`¡Listo! Recibimos tu solicitud n.º ${uno.numero}. Te responderemos en menos de lo que sacas una muela 🦷`);
    expect(dos).toMatchObject({ id: uno.id, existente: true });
    expect(dos.texto).toBe("Gracias, lo agrego. Lo sigo revisando.");
    const [t, ...resto] = await tickets();
    expect(resto).toHaveLength(0);
    expect(t.summary).toBe("la caja no abre\n+ tampoco guarda el cobro");
  });

  it("doble toque simultáneo: un solo ticket, con y sin conversación previa", async () => {
    const chatId = await conversacion();
    const [a, b] = await Promise.all([1, 2].map(() => createTicket(dentist, { chatId, categoria: "error", resumen: "la caja no abre" })));
    expect(a.id).toBe(b.id);
    const [c, d] = await Promise.all([1, 2].map(() => createTicket(dentist, { categoria: "uso", resumen: "necesito ayuda con papeleo" })));
    expect(c.id).toBe(d.id);
    expect(c.chatId).toMatch(/^sop-/);
    expect(await tickets()).toHaveLength(2);
    // Lo siguiente en esa conversación se suma a la misma.
    expect((await createTicket(dentist, { chatId: c.chatId, categoria: "uso", resumen: "es la relación del mes" })).id).toBe(c.id);
  });

  it("cerrado el ticket, un problema nuevo crea otro", async () => {
    const chatId = await conversacion();
    const uno = await createTicket(dentist, { chatId, categoria: "error", resumen: "la caja no abre" });
    await sql("update support_tickets set status='resuelto' where id=$1", [uno.id]);
    const dos = await createTicket(dentist, { chatId, categoria: "error", resumen: "ahora falla el papeleo" });
    expect(dos.existente).toBe(false);
    expect(dos.id).not.toBe(uno.id);
  });

  it("con dos abiertas de antes (como en la demo) no crea una tercera ni borra ninguna", async () => {
    const chatId = await conversacion();
    for (const [i, id] of ["tkt-vieja-1", "tkt-vieja-2"].entries()) {
      await sql("insert into support_tickets (id, chat_id, clinic_id, user_id, category, summary, created_at) values ($1,$2,$3,$4,'otro',$1, now() - ($5::int * interval '1 minute'))", [id, chatId, dentist.clinicId, dentist.id, 2 - i]);
    }
    expect((await createTicket(dentist, { chatId, categoria: "otro", resumen: "algo más que contar" })).id).toBe("tkt-vieja-1");
    expect(await tickets()).toHaveLength(2);
  });

  it("IA que escala y luego pide soporte: mismo número y un solo mensaje", async () => {
    process.env.SUPPORT_AI_ENABLED = "true";
    process.env.ANTHROPIC_API_KEY = "clave-ficticia";
    crear.mockReset();
    crear.mockResolvedValue(simulada({ entrada: "Por la guía no puedo revisarlo.", escalar: true, motivo: "no carga", pregunta: "" }));
    const r = await sendMessage(dentist, null, XAVIER);
    const [t] = await tickets();
    expect(r.respuesta).toBe(avisoTicket(t.numero, false)); // nada del texto de la IA delante
    const otra = await sendMessage(dentist, r.chatId, "quiero soporte avanzado");
    expect(otra.respuesta).toBe(avisoTicket(t.numero, true));
    expect(await tickets()).toHaveLength(1);
    delete process.env.SUPPORT_AI_ENABLED;
    delete process.env.ANTHROPIC_API_KEY;
  });

  it("una consulta muy larga no hace fallar el escalado", async () => {
    process.env.SUPPORT_AI_ENABLED = "true";
    process.env.ANTHROPIC_API_KEY = "clave-ficticia";
    crear.mockReset();
    crear.mockResolvedValue(simulada({ entrada: "x", escalar: true, motivo: "falla", pregunta: "" }));
    expect((await sendMessage(dentist, null, "falla la caja ".repeat(71))).respuesta).toContain("¡Listo!");
    delete process.env.SUPPORT_AI_ENABLED;
    delete process.env.ANTHROPIC_API_KEY;
  });
});

describe("tono y ayuda de la Agenda", () => {
  it.each([XAVIER, "la agenda no muestra citas", "no me aparecen los pacientes en el calendario"])("sin IA, %j recibe pasos y una pregunta", (q) => {
    const r = buscarRespuesta(q);
    expect(r.ids[0]).toBe("agenda_vacia");
    expect(r.respuesta).toMatch(/1\. .*Agenda[\s\S]*3\. Recarga[\s\S]*¿la pantalla vacía, un mensaje de error o solo faltan algunas citas\?$/);
  });

  it("los temas concretos siguen ganando", () => {
    for (const q of ["¿cómo agendo una cita?", "¿cómo creo una cita?", "quiero crear una cita"]) expect(buscarRespuesta(q).ids[0], q).toBe("agendar");
    expect(buscarRespuesta("no veo la caja ni los cobros").ids[0]).toBe("caja");
  });

  it("ningún texto trata de usted, nombra la guía ni un menú que no existe", () => {
    const textos = [...KB, ...kbIngreso(true), ...kbIngreso(false)].map((e) => e.respuesta).join("\n");
    expect(textos).not.toMatch(/«Citas»|la guía|\b(escriba|abra|pulse|usted|su solicitud)\b/i);
    expect(readFileSync("src/components/SupportChat.tsx", "utf8")).toContain("No escribas nombres ni datos de pacientes. Ocultamos cédulas y teléfonos, pero es mejor no ponerlos.");
  });

  it("si la IA menciona «la guía», responde la ayuda local", async () => {
    process.env.SUPPORT_AI_ENABLED = "true";
    process.env.ANTHROPIC_API_KEY = "clave-ficticia";
    crear.mockReset();
    crear.mockResolvedValue(simulada({ entrada: "Por la guía no puedo revisar eso.", escalar: false, motivo: "" }));
    expect(await preguntarIA([{ role: "usuario", body: XAVIER }])).toBeNull();
    expect((await sendMessage(dentist, null, XAVIER)).respuesta).toContain(KB.find((e) => e.id === "agenda_vacia")!.respuesta);
    crear.mockResolvedValue(simulada({ en_tema: true, entrada: "Según la guía, espera." }));
    expect(await preguntarIngreso("no puedo entrar", kbIngreso(false))).toBeNull();
    const sistema = crear.mock.calls[0][0].system[0].text as string;
    for (const regla of ["de «tú»", "3 pasos", "sin prometer plazos", "no escales todavía", "Nunca menciones"]) expect(sistema).toContain(regla);
    expect(sistema).not.toContain("# Guía");
  });
});
