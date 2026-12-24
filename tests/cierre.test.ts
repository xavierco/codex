/** Cierre por el cliente (msg 4836): el código pregunta con botones; nunca cierra sin confirmación. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addAssistant, login, setupClinic, userBySession } from "@/lib/accounts";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { sendMessage } from "@/lib/support/chat";
import { opcionesDe, saludoHora } from "@/lib/support/forma";
import { atender } from "@/lib/support/mesa";
import * as textos from "@/lib/support/textos";

vi.mock("server-only", () => ({}));
const crear = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error {
    status = 500;
  }
  return { default: class { static APIError = APIError; messages = { create: crear }; } };
});

const XAVIER = "vale gracias ya lo encontre cual era el problema gracias";
const clave = "clave-de-prueba-1";
let dentista: User;
const entrar = async (u: string) => (await userBySession(await login(u, clave)))!;

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  delete process.env.SUPPORT_AI_ENABLED;
  await setupClinic("Consultorio Cierre", "", { fullName: "Carla Rivas", username: "carla", password: clave });
  dentista = await entrar("carla");
  await addAssistant(dentista, { fullName: "Asis Cierre", username: "asis", password: clave });
});
beforeEach(async () => {
  delete process.env.SUPPORT_AI_ENABLED;
  await sql("delete from support_messages");
  await sql("delete from support_tickets");
  await sql("delete from support_chats");
});
afterAll(async () => {
  delete process.env.ANTHROPIC_API_KEY;
  await closeDb();
});

const decir = (chatId: string | null, texto: string) => sendMessage(dentista, chatId, texto);
const ticket = async () => (await sql<{ numero: string; status: string; summary: string }>("select numero, status, summary from support_tickets"))[0];
async function conSolicitud() {
  const { chatId } = await decir(null, "la caja no abre");
  await decir(chatId, "quiero soporte avanzado");
  await decir(chatId, "envíalo");
  return { chatId, numero: (await ticket()).numero, antes: (await ticket()).status };
}
const despedida = (cerrada: boolean) => textos.despedida("Carla", saludoHora(new Date()), cerrada);

it("«¿tienen respaldo mis datos?»: respuesta fija, sin frecuencia ni tiempos", async () => {
  for (const pregunta of ["¿tienen respaldo mis datos?", "¿hacen copias de seguridad?", "no encuentro el backup"]) expect((await decir(null, pregunta)).respuesta).toBe(textos.COPIAS);
});

describe("con solicitud abierta", () => {
  it("la frase de Xavier pregunta con botones; «Sí, ciérrala» cierra, se despide y lo siguiente empieza de nuevo", async () => {
    const s = await conSolicitud();
    const r = await decir(s.chatId, XAVIER);
    expect(r.respuesta).toBe(`¡Qué bueno que ya quedó, Carla! ¿Cierro tu solicitud n.º ${s.numero}?`);
    expect(opcionesDe(r.respuesta)).toEqual(["Sí, ciérrala", "No, sigue pendiente"]);
    expect((await ticket()).status).toBe(s.antes);
    const fin = await decir(s.chatId, "Sí, ciérrala");
    expect(fin.respuesta).toBe(despedida(true));
    expect(fin.respuesta).toContain("Listo, quedó cerrada. Gracias por escribirnos, Carla. ¡Que tengas un");
    expect((await ticket()).status).toBe("resuelto");
    expect((await ticket()).summary).toContain("Cerrada por el cliente");
    // El nombre se muestra pero no se guarda (el historial puede llegar a la IA).
    expect(JSON.stringify(await sql("select body from support_messages"))).not.toContain("Carla");
    expect((await decir(s.chatId, "¿cómo hago un respaldo?")).nueva).toBe(true);
  });

  it.each(["sí", "ciérralo", "sí, gracias", "claro"])("por texto, «%s» también confirma", async (texto) => {
    const s = await conSolicitud();
    await decir(s.chatId, XAVIER);
    expect((await decir(s.chatId, texto)).respuesta).toBe(despedida(true));
    expect((await ticket()).status).toBe("resuelto");
  });

  it.each(["No, sigue pendiente", "no, sigue igual", "ya funciona pero ahora no puedo cobrar"])("«%s»: sigue abierta y pregunta qué falta", async (texto) => {
    const s = await conSolicitud();
    await decir(s.chatId, XAVIER);
    expect((await decir(s.chatId, texto)).respuesta).toBe(textos.QUE_FALTA);
    expect((await ticket()).status).toBe("abierto");
    await decir(s.chatId, "sale la pantalla en blanco al cobrar");
    expect((await ticket()).summary).toContain("sale la pantalla en blanco al cobrar");
  });

  it.each(["ok", "gracias"])("a la pregunta, «%s» no confirma: se vuelve a preguntar", async (texto) => {
    const s = await conSolicitud();
    await decir(s.chatId, XAVIER);
    const r = await decir(s.chatId, texto);
    expect(r.respuesta).toBe(textos.cierroSeguro(s.numero));
    expect(opcionesDe(r.respuesta)).toHaveLength(2);
    expect((await ticket()).status).toBe(s.antes);
  });

  it.each(["gracias", "ok ya", "ya funciona pero ahora no puedo cobrar", "no, sigue igual"])("«%s» sin más no cierra ni pregunta si cierra", async (texto) => {
    const s = await conSolicitud();
    const r = await decir(s.chatId, texto);
    expect(r.respuesta).not.toContain("¿Cierro");
    expect((await ticket()).status).not.toBe("resuelto");
  });
});

describe("sin solicitud", () => {
  it("la frase de Xavier pregunta si necesita algo más; «No, eso es todo» se despide sin hablar de cerrar", async () => {
    const { chatId } = await decir(null, "la agenda no muestra la cita");
    const r = await decir(chatId, XAVIER);
    expect(r.respuesta).toBe("¡Qué bueno que ya quedó, Carla! ¿Te ayudo con algo más?");
    expect(opcionesDe(r.respuesta)).toEqual(["No, eso es todo", "Sí, otra cosa"]);
    const fin = await decir(chatId, "No, eso es todo");
    expect(fin.respuesta).toBe(despedida(false));
    expect(fin.respuesta).not.toContain("cerrada");
    expect((await decir(chatId, "hola")).nueva).toBe(true);
    expect(await sql("select 1 from support_tickets")).toHaveLength(0);
  });

  it("«Sí, otra cosa» sigue la conversación; «gracias» tras la despedida no la reabre", async () => {
    const { chatId } = await decir(null, XAVIER);
    expect((await decir(chatId, "Sí, otra cosa")).respuesta).toBe(textos.CUENTAME);
    await decir(chatId, "ya funcionó");
    await decir(chatId, "no, gracias");
    const r = await decir(chatId, "gracias");
    expect(r.respuesta).toBe(textos.CON_GUSTO);
    expect(r.nueva).toBeUndefined();
  });

  it("la IA solo clasifica: si marca resuelto, la frase la pone el código; si el texto lo desmiente, no", async () => {
    process.env.SUPPORT_AI_ENABLED = "true";
    process.env.ANTHROPIC_API_KEY = "clave-ficticia";
    crear.mockResolvedValue({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ entrada: "Me alegra.", pasos: [], pregunta: "", escalar: false, resuelto: true }) }] });
    expect((await decir(null, "listo, el cobro salió bien")).respuesta).toBe("¡Qué bueno que ya quedó, Carla! ¿Te ayudo con algo más?");
    expect((await decir(null, "el cobro no salió")).respuesta).not.toContain("¡Qué bueno");
  });

  it("la despedida según la hora", () => {
    expect(textos.despedida("Ana", "Buenos días", false)).toBe("Listo. Gracias por escribirnos, Ana. ¡Que tengas un buen día! Aquí estamos cuando nos necesites.");
    expect(textos.despedida("Ana", "Buenas tardes", true)).toContain("una buena tarde");
    expect(textos.despedida("Ana", "Buenas noches", true)).toContain("una buena noche");
  });
});
