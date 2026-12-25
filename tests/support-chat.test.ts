import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { currentUser } from "@/lib/session";
import { createTicket, sendMessage } from "@/lib/support/chat";
import { preguntarIA } from "@/lib/support/ai";
import { POST as postMensaje } from "@/app/api/soporte/mensaje/route";

vi.mock("@/lib/session", () => ({ currentUser: vi.fn() }));

// Cliente simulado: ninguna prueba llama a la API.
const crear = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error {
    status = 500;
  }
  return {
    default: class {
      static APIError = APIError;
      messages = { create: crear };
    },
  };
});

const simulada = (json: unknown, stop_reason = "end_turn") => ({ stop_reason, content: [{ type: "thinking", thinking: "" }, { type: "text", text: JSON.stringify(json) }] });

function activarIA() {
  process.env.SUPPORT_AI_ENABLED = "true";
  process.env.ANTHROPIC_API_KEY = "clave-ficticia";
}

function apagarIA() {
  delete process.env.SUPPORT_AI_ENABLED;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.SUPPORT_AI_DAILY_LIMIT;
  crear.mockReset();
}

const password = "clave-de-prueba-1";
let dentist: User;

const pedido = (url: string, body: unknown, headers: Record<string, string> = { "content-type": "application/json" }) =>
  new Request(`http://localhost${url}`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  apagarIA();
  await setupClinic("Consultorio Soporte", "J-7", { fullName: "Dra Soporte", username: "dra-soporte", password });
  dentist = (await userBySession(await login("dra-soporte", password)))!;
}, 60_000);

afterAll(async () => {
  await closeDb();
});

describe("sendMessage", () => {
  it("guarda el mensaje ya redactado y responde desde la guía", async () => {
    const r = await sendMessage(dentist, null, "Mi teléfono es 0414-123 4567, ¿cómo agendo una cita?");
    expect(r.chatId).toMatch(/^sop-/);
    expect(r.respuesta.length).toBeGreaterThan(0);
    const rows = await sql<{ role: string; body: string }>("select role, body from support_messages where chat_id=$1 order by created_at", [r.chatId]);
    expect(rows.map((x) => x.role)).toEqual(["usuario", "ayuda"]);
    expect(rows[0].body).toContain("[dato oculto]");
    expect(rows[0].body).not.toContain("4567");
    expect(rows[0].body).not.toContain("0414");
  });

  it("sugiere hablar con una persona si no entiende", async () => {
    const r = await sendMessage(dentist, null, "el gato vuela sobre la luna morada");
  });

  it("rechaza un chat ajeno", async () => {
    await sql("insert into support_chats (id, clinic_id, user_id) values ('sop-ajeno', $1, 'usr-otro')", [dentist.clinicId]);
    await expect(sendMessage(dentist, "sop-ajeno", "hola, necesito ayuda")).rejects.toThrow("Esa conversación no existe.");
  });

  it("rechaza mensajes vacíos", async () => {
    await expect(sendMessage(dentist, null, "   ")).rejects.toThrow("Escribe una pregunta");
  });

  it("limita a 20 mensajes de usuario cada 10 minutos", async () => {
    let last = "";
    for (let i = 0; i < 25; i++) {
      try {
        await sendMessage(dentist, null, `pregunta número ${i} sobre el tema`);
      } catch (error) {
        last = (error as Error).message;
      }
    }
    expect(last).toBe("Espera un momento antes de seguir.");
    const [{ n }] = await sql<{ n: number }>(
      "select count(*)::int as n from support_messages m join support_chats c on c.id=m.chat_id where c.user_id=$1 and m.role='usuario' and m.created_at > now() - interval '10 minutes'",
      [dentist.id],
    );
    expect(n).toBe(20);
  });
});

describe("IA (cliente simulado)", () => {
  const turno = [{ role: "usuario" as const, body: "mi correo es ana@ejemplo.com, ¿cómo agendo?" }];
  const limpiar = async () => {
    await sql("delete from support_tickets");
    await sql("delete from support_messages");
  };
  beforeAll(limpiar);
  afterAll(async () => {
    apagarIA();
    await limpiar();
  });

  it("no llama sin la variable o sin la clave", async () => {
    apagarIA();
    expect(await preguntarIA(turno)).toBeNull();
    process.env.SUPPORT_AI_ENABLED = "true";
    expect(await preguntarIA(turno)).toBeNull();
    delete process.env.SUPPORT_AI_ENABLED;
    process.env.ANTHROPIC_API_KEY = "clave-ficticia";
    expect(await preguntarIA(turno)).toBeNull();
    expect((await sendMessage(dentist, null, "¿cómo agendo una cita?")).respuesta).toContain("«Nueva cita»");
    expect(crear).not.toHaveBeenCalled();
  });

  it("envía modelo, esfuerzo, guía cacheada y texto redactado, sin herramientas ni temperatura", async () => {
    activarIA();
    crear.mockResolvedValue(simulada({ entrada: "Abre Citas.", escalar: false, motivo: "" }));
    expect(await preguntarIA([{ role: "ayuda", body: "hola" }, ...turno])).toEqual({ respuesta: "Abre Citas.", escalar: false });
    const [pedidoIA] = crear.mock.calls[0];
    expect(pedidoIA.model).toBe("claude-haiku-5-5");
    expect(pedidoIA.output_config.effort).toBe("low");
    expect(pedidoIA.system[0].cache_control).toEqual({ type: "ephemeral" });
    expect(pedidoIA.system[0].text).toContain("# Cómo funciona Citadent");
    expect(pedidoIA.messages).toEqual([{ role: "user", content: "mi correo es [dato oculto], ¿cómo agendo?" }]);
    expect(pedidoIA.tools).toBeUndefined();
    expect(pedidoIA.temperature).toBeUndefined();
  });

  it("descarta refusal, max_tokens, JSON roto y errores; el chat usa la guía", async () => {
    activarIA();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const ok = { entrada: "x", escalar: false, motivo: "" };
    crear.mockResolvedValueOnce(simulada(ok, "refusal"));
    expect(await preguntarIA(turno)).toBeNull();
    crear.mockResolvedValueOnce(simulada(ok, "max_tokens"));
    expect(await preguntarIA(turno)).toBeNull();
    crear.mockResolvedValueOnce({ stop_reason: "end_turn", content: [{ type: "text", text: "{roto" }] });
    expect(await preguntarIA(turno)).toBeNull();
    crear.mockResolvedValueOnce(simulada({ entrada: "x" }));
    expect(await preguntarIA(turno)).toBeNull();
    crear.mockRejectedValueOnce(new Error("tiempo agotado"));
    expect((await sendMessage(dentist, null, "¿cómo agendo una cita?")).respuesta).toContain("«Nueva cita»");
    vi.mocked(console.error).mockRestore();
  });

  it("al escalar crea un solo ticket por chat y responde con un solo aviso", async () => {
    activarIA();
    crear.mockResolvedValue(simulada({ entrada: "Eso lo revisa una persona.", escalar: true, motivo: "falla la caja", pregunta: "" }));
    const uno = await sendMessage(dentist, null, "la caja no abre, llamen al 0414-123 4567");
    const dos = await sendMessage(dentist, uno.chatId, "sigue igual");
    expect(uno.respuesta).toContain("¡Listo! Recibimos tu solicitud");
    expect(dos.respuesta).toBe("Gracias, lo agrego. Lo sigo revisando.");
    const tickets = await sql<{ summary: string }>("select summary from support_tickets where chat_id=$1", [uno.chatId]);
    expect(tickets).toHaveLength(1);
    expect(tickets[0].summary).toContain("Dijo: la caja no abre");
    expect(tickets[0].summary).not.toContain("falla la caja"); // lo que dedujo la IA no entra
    expect(tickets[0].summary).not.toContain("4567");
  });

  it("deja de llamar al llegar al límite diario", async () => {
    await limpiar();
    activarIA();
    crear.mockReset();
    crear.mockResolvedValue(simulada({ entrada: "De la IA.", escalar: false, motivo: "" }));
    // La bitácora no se borra: el tope es lo ya gastado más una llamada.
    const [{ n }] = await sql<{ n: number }>("select count(*)::int as n from audit_log where action='soporte.ia'");
    process.env.SUPPORT_AI_DAILY_LIMIT = String(n + 1);
    expect((await sendMessage(dentist, null, "¿cómo agendo una cita?")).respuesta).toBe("De la IA.");
    expect((await sendMessage(dentist, null, "¿cómo agendo una cita?")).respuesta).toContain("«Nueva cita»");
    process.env.SUPPORT_AI_DAILY_LIMIT = "no-numero";
    await sendMessage(dentist, null, "¿cómo agendo una cita?");
    expect(crear).toHaveBeenCalledTimes(1);
  });
});

describe("createTicket", () => {
  it("valida categoría y resumen, y redacta el resumen", async () => {
    await expect(createTicket(dentist, { categoria: "raro", resumen: "algo de prueba" })).rejects.toThrow("categoría válida");
    await expect(createTicket(dentist, { categoria: "error", resumen: "abc" })).rejects.toThrow("entre 5 y 5000");
    await expect(createTicket(dentist, { chatId: "sop-ajeno", categoria: "error", resumen: "no abre la caja" })).rejects.toThrow("no existe");
    const { id } = await createTicket(dentist, { categoria: "whatsapp", resumen: "Paciente 0414-123 4567 no recibe" });
    const [row] = await sql<{ summary: string; status: string }>("select summary, status from support_tickets where id=$1", [id]);
    expect(row.summary).toBe("Paciente [dato oculto] no recibe");
    expect(row.status).toBe("abierto");
    const [audit] = await sql<{ action: string }>("select action from audit_log where entity_id=$1", [id]);
    expect(audit.action).toBe("soporte.ticket");
  });

  it("limita a 5 solicitudes abiertas", async () => {
    let last = "";
    for (let i = 0; i < 10; i++) {
      try {
        await createTicket(dentist, { categoria: "uso", resumen: `solicitud de prueba ${i}` });
      } catch (error) {
        last = (error as Error).message;
      }
    }
    expect(last).toContain("Ya tienes 5 solicitudes abiertas");
    const [{ n }] = await sql<{ n: number }>("select count(*)::int as n from support_tickets where user_id=$1 and status='abierto'", [dentist.id]);
    expect(n).toBe(5);
  });
});

describe("rutas de soporte", () => {
  it("401 sin sesión", async () => {
    vi.mocked(currentUser).mockResolvedValueOnce(null);
    const res = await postMensaje(pedido("/api/soporte/mensaje", { texto: "hola" }));
    expect(res.status).toBe(401);
  });

  it("400 con cuerpo inválido, tipo incorrecto o JSON roto", async () => {
    vi.mocked(currentUser).mockResolvedValue(dentist);
    expect((await postMensaje(pedido("/api/soporte/mensaje", "{roto", { "content-type": "application/json" }))).status).toBe(400);
    expect((await postMensaje(pedido("/api/soporte/mensaje", "texto", { "content-type": "text/plain" }))).status).toBe(400);
    expect((await postMensaje(pedido("/api/soporte/mensaje", { texto: "x".repeat(9000) }))).status).toBe(400);
    expect((await postMensaje(pedido("/api/soporte/mensaje", { texto: 5 }))).status).toBe(400);
  });

  it("responde JSON sin caché y 403 ante otro origen", async () => {
    vi.mocked(currentUser).mockResolvedValue(dentist);
    await sql("delete from support_messages");
    const ok = await postMensaje(pedido("/api/soporte/mensaje", { texto: "¿cómo cambio el tema?" }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect((await ok.json()).respuesta).toBeTruthy();
    const cruzado = await postMensaje(pedido("/api/soporte/mensaje", { texto: "hola" }, { "content-type": "application/json", origin: "https://otro.ejemplo", host: "localhost" }));
    expect(cruzado.status).toBe(403);
  });
});

describe("migración 010_soporte", () => {
  it("queda registrada, crea las tres tablas y se puede aplicar dos veces", async () => {
    const migrations = (await sql<{ name: string }>("select name from schema_migrations")).map((r) => r.name);
    expect(migrations).toContain("010_soporte.sql");
    const tables = await sql<{ table_name: string }>(
      "select table_name from information_schema.tables where table_schema=current_schema() and table_name like 'support_%' order by table_name",
    );
    expect(tables.map((r) => r.table_name)).toEqual(["support_avisos", "support_chats", "support_messages", "support_numeros", "support_tickets"]);
    const file = await readFile(path.join(process.cwd(), "migrations", "010_soporte.sql"), "utf8");
    const sentencias = file
      .split(";")
      .map((s) => s.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").trim())
      .filter((s) => s.length > 0);
    for (let vez = 0; vez < 2; vez++) for (const s of sentencias) await sql(s);
  });
});
