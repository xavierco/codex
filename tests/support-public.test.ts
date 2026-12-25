import { readdir, readFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import PublicSupportChat, { prepararPregunta } from "@/components/PublicSupportChat";
import SoportePagina from "@/components/SoportePagina";
import { setupClinic } from "@/lib/accounts";
import { closeDb, sql } from "@/lib/db";
import { ipDeVisitante, marcarIpReal } from "@/lib/support/ip";
import { FUERA_DE_TEMA, LIMITE_VISITANTE } from "@/lib/support/public";
import { redactPublico } from "@/lib/support/redact";
import { POST } from "@/app/api/soporte/publico/route";

vi.mock("server-only", () => ({}));
// Visitante sin cookies: así ve las páginas quien no ha entrado.
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));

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

const simulada = (json: unknown, stop_reason = "end_turn") => ({ stop_reason, content: [{ type: "text", text: JSON.stringify(json) }] });

function activarIA() {
  process.env.SUPPORT_AI_ENABLED = "true";
  process.env.ANTHROPIC_API_KEY = "clave-ficticia";
}

type Extra = { cookie?: string; headers?: Record<string, string> };
async function preguntar(texto: unknown, ip: string, extra: Extra = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": ip, ...extra.headers };
  if (extra.cookie) headers.cookie = extra.cookie;
  const res = await POST(new Request("http://localhost/api/soporte/publico", { method: "POST", headers, body: JSON.stringify({ texto }) }));
  const datos = (await res.json()) as { respuesta?: string; agotado?: boolean; restantes?: number; error?: string };
  return { status: res.status, datos, setCookie: res.headers.get("set-cookie") ?? "", cookie: (res.headers.get("set-cookie") ?? "").split(";")[0] };
}

const PREGUNTA = "olvidé mi contraseña";

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  await setupClinic("Consultorio Secreto", "J-9", { fullName: "Dra Publica", username: "dra-publica", password: "clave-de-prueba-1" });
}, 60_000);

beforeEach(async () => {
  process.env.SUPPORT_PUBLIC_ENABLED = "true";
  process.env.SUPPORT_PUBLIC_TRUST_PROXY = "true";
  delete process.env.SUPPORT_PUBLIC_AI_DAILY_LIMIT;
  delete process.env.SUPPORT_AI_ENABLED;
  delete process.env.ANTHROPIC_API_KEY;
  crear.mockReset();
  await sql("delete from public_help_uses");
});

afterAll(async () => {
  delete process.env.SUPPORT_PUBLIC_ENABLED;
  delete process.env.SUPPORT_PUBLIC_TRUST_PROXY;
  await closeDb();
});

describe("chat público", () => {
  it("apagado por defecto: 404 y sin contar nada", async () => {
    delete process.env.SUPPORT_PUBLIC_ENABLED;
    expect((await preguntar(PREGUNTA, "10.0.0.1")).status).toBe(404);
    expect(await sql("select 1 from public_help_uses")).toHaveLength(0);
  });

  it("responde desde la guía sin IA, con cookie httpOnly firmada", async () => {
    const r = await preguntar(PREGUNTA, "10.0.0.2");
    expect(r.status).toBe(200);
    expect(r.datos.respuesta).toContain("Olvidé mi contraseña");
    expect(r.datos.restantes).toBe(2);
    expect(r.setCookie).toMatch(/^citadent_ayuda=[\w-]+\.[\w-]+; Path=\/api\/soporte\/publico; Max-Age=86400; HttpOnly; SameSite=Lax$/);
    expect(crear).not.toHaveBeenCalled();
    const https = await preguntar(PREGUNTA, "10.0.0.2", { headers: { "x-forwarded-proto": "https" } });
    expect(https.setCookie).toContain("; Secure");
  });

  it("bloquea la 4.ª consulta, también sin cookie y con cookie desde otra IP", async () => {
    let cookie = "";
    for (let i = 0; i < 3; i++) {
      const r = await preguntar(PREGUNTA, "10.0.0.3", { cookie });
      expect(r.status).toBe(200);
      cookie = r.cookie;
    }
    const cuarta = await preguntar(PREGUNTA, "10.0.0.3", { cookie });
    expect(cuarta.datos).toMatchObject({ respuesta: LIMITE_VISITANTE, agotado: true, restantes: 0 });
    expect((await preguntar(PREGUNTA, "10.0.0.3")).datos.respuesta).toBe(LIMITE_VISITANTE);
    expect((await preguntar(PREGUNTA, "10.9.9.9", { cookie })).datos.respuesta).toBe(LIMITE_VISITANTE);
    expect((await preguntar(PREGUNTA, "10.9.9.8")).datos.restantes).toBe(2);
  });

  it("una cookie inventada no sirve y la IP no se guarda en claro", async () => {
    const r = await preguntar(PREGUNTA, "203.0.113.77", { cookie: "citadent_ayuda=otro.firmafalsa" });
    expect(r.cookie).not.toContain("=otro.");
    const filas = await sql<{ visitor: string; ip_hash: string }>("select visitor, ip_hash from public_help_uses");
    expect(filas).toHaveLength(1);
    expect(filas[0].visitor).not.toBe("otro");
    expect(JSON.stringify(filas)).not.toContain("203.0.113.77");
  });

  it("agrupa IPv6 por /64", async () => {
    for (let i = 1; i <= 3; i++) await preguntar(PREGUNTA, `2001:db8:1:2::${i}`);
    expect((await preguntar(PREGUNTA, "2001:0db8:0001:0002:ffff::1")).datos.respuesta).toBe(LIMITE_VISITANTE);
    expect((await preguntar(PREGUNTA, "2001:db8:1:3::1")).datos.restantes).toBe(2);
  });

  it("con proxy solo vale la última entrada de X-Forwarded-For", async () => {
    for (let i = 0; i < 3; i++) await preguntar(PREGUNTA, `1.2.3.${i}, 198.51.100.5`);
    expect((await preguntar(PREGUNTA, "9.9.9.9, 198.51.100.5")).datos.respuesta).toBe(LIMITE_VISITANTE);
  });

  it("aguanta peticiones simultáneas: solo pasan 3", async () => {
    const todas = await Promise.all(Array.from({ length: 8 }, () => preguntar(PREGUNTA, "10.0.0.4")));
    expect(todas.filter((r) => r.datos.respuesta !== LIMITE_VISITANTE)).toHaveLength(3);
  });

  it("con el tope global de IA agotado responde la guía local, y el límite de 3 sigue", async () => {
    activarIA();
    crear.mockResolvedValue(simulada({ en_tema: true, entrada: "Respuesta de la IA." }));
    process.env.SUPPORT_PUBLIC_AI_DAILY_LIMIT = "2";
    await preguntar(PREGUNTA, "10.0.1.1");
    await preguntar(PREGUNTA, "10.0.1.2");
    for (const restantes of [2, 1, 0]) {
      const r = await preguntar(PREGUNTA, "10.0.1.3");
      expect(r.datos.respuesta).toContain("Olvidé mi contraseña");
      expect(r.datos.restantes).toBe(restantes);
    }
    expect((await preguntar(PREGUNTA, "10.0.1.3")).datos.respuesta).toBe(LIMITE_VISITANTE);
    expect(crear).toHaveBeenCalledTimes(2);
    process.env.SUPPORT_PUBLIC_AI_DAILY_LIMIT = "nada";
    expect((await preguntar(PREGUNTA, "10.0.1.4")).datos.respuesta).toContain("Olvidé mi contraseña");
    expect(crear).toHaveBeenCalledTimes(2);
  });

  it("la guía menciona el correo solo si la recuperación por correo está encendida", async () => {
    expect((await preguntar(PREGUNTA, "10.0.3.1")).datos.respuesta).toContain("no se envían correos");
    process.env.RESET_EMAIL_ENABLED = "true";
    process.env.RESEND_API_KEY = "re_ficticia";
    const r = await preguntar(PREGUNTA, "10.0.3.2");
    expect(r.datos.respuesta).toContain("escribe tu correo");
    expect(r.datos.respuesta).not.toContain("no se envían correos");
    delete process.env.RESET_EMAIL_ENABLED;
    delete process.env.RESEND_API_KEY;
  });

  it("manda a la IA solo el mensaje actual, redactado, sin herramientas ni datos de la base", async () => {
    activarIA();
    crear.mockResolvedValue(simulada({ en_tema: true, entrada: "Escribe a ana@example.com o a contacto.citadent@gmail.com." }));
    const r = await preguntar("Soy ana@example.com, mi usuario es anaperez y mi contraseña es Perro Azul 2024", "10.0.0.5");
    expect(crear).toHaveBeenCalledTimes(1);
    const pedido = crear.mock.calls[0][0];
    expect(pedido.tools).toBeUndefined();
    expect(pedido.messages).toHaveLength(1);
    for (const secreto of ["ana@example.com", "anaperez", "Perro", "Azul", "2024"]) expect(pedido.messages[0].content).not.toContain(secreto);
    expect(JSON.stringify(pedido.system)).not.toContain("Consultorio Secreto");
    expect(JSON.stringify(pedido.system)).not.toContain("dra-publica");
    expect(r.datos.respuesta).toBe("Escribe a [dato oculto] o a contacto.citadent@gmail.com.");
  });

  it("fuera de tema: respuesta fija, con IA y sin ella", async () => {
    expect((await preguntar("¿cómo le cobro a un paciente?", "10.0.0.6")).datos.respuesta).toBe(FUERA_DE_TEMA);
    activarIA();
    crear.mockResolvedValue(simulada({ en_tema: false, entrada: "La capital es Caracas." }));
    expect((await preguntar("¿cuál es la capital?", "10.0.0.6")).datos.respuesta).toBe(FUERA_DE_TEMA);
  });

  it("si la IA falla o responde mal, usa la guía local", async () => {
    activarIA();
    const malas = [
      () => Promise.reject(new Error("boom interno")),
      () => Promise.resolve(simulada({ en_tema: true, entrada: "x" }, "max_tokens")),
      () => Promise.resolve(simulada({ otra: 1 })),
    ];
    for (const [i, mala] of malas.entries()) {
      crear.mockImplementation(mala);
      const r = await preguntar(PREGUNTA, `10.0.2.${i}`);
      expect(r.status).toBe(200);
      expect(r.datos.respuesta).toContain("Olvidé mi contraseña");
      expect(JSON.stringify(r.datos)).not.toContain("boom");
    }
    delete process.env.ANTHROPIC_API_KEY;
    crear.mockReset();
    expect((await preguntar(PREGUNTA, "10.0.2.9")).datos.respuesta).toContain("Olvidé mi contraseña");
    expect(crear).not.toHaveBeenCalled();
  });

  it("rechaza otro origen, vacío, demasiado largo y no-texto sin gastar consultas", async () => {
    expect((await preguntar(PREGUNTA, "10.0.0.7", { headers: { origin: "https://otro.ejemplo", host: "localhost" } })).status).toBe(403);
    expect((await preguntar(PREGUNTA, "10.0.0.7", { headers: { "sec-fetch-site": "cross-site" } })).status).toBe(403);
    expect((await preguntar("   ", "10.0.0.7")).status).toBe(400);
    expect((await preguntar("a".repeat(501), "10.0.0.7")).status).toBe(400);
    expect((await preguntar(5, "10.0.0.7")).status).toBe(400);
    expect((await preguntar("a".repeat(20_000), "10.0.0.7")).datos.error).toBe("Mensaje demasiado grande.");
    expect(await sql("select 1 from public_help_uses")).toHaveLength(0);
  });

  it("no crea tickets ni guarda lo escrito", async () => {
    await preguntar("olvidé mi contraseña, quiero hablar con una persona", "10.0.0.8");
    for (const tabla of ["support_tickets", "support_chats", "support_messages"]) expect(await sql(`select 1 from ${tabla}`)).toHaveLength(0);
  });
});

describe("IP sin proxy", () => {
  it("sale de la conexión y no de cabeceras del cliente", async () => {
    delete process.env.SUPPORT_PUBLIC_TRUST_PROXY;
    const falsa = new Request("http://localhost/", { headers: { "x-forwarded-for": "8.8.8.8", "x-ip": "8.8.8.8" } });
    expect(ipDeVisitante(falsa.headers)).toBe("desconocida");

    marcarIpReal();
    const server = http.createServer((req, res) => {
      res.end(ipDeVisitante(new Headers(req.headers as Record<string, string>)));
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, { headers: { "x-forwarded-for": "8.8.8.8" } });
    expect(await res.text()).toBe("127.0.0.1");
    server.close();
  });
});

describe("redactPublico", () => {
  it.each([
    ["mi clave es abc123XY", "abc123XY"],
    ["contraseña: Sol.Luna", "Sol.Luna"],
    ["mi password=hunter2 y no entra", "hunter2"],
    ["el código es ABCDE-FGHJK-MNPQR-STUVW", "FGHJK"],
    ["puse 7KQ2M9XZAB y nada", "7KQ2M9XZAB"],
    ["me llegó 482 913", "913"],
    ["entro con Gato#Feliz", "Gato#Feliz"],
    ["soy juan@correo.com", "juan@correo.com"],
    ["llámenme al 0414-123 4567", "4567"],
    ["mi clave Perro", "Perro"],
    ["contraseña Perro", "Perro"],
    ["la clave Perro no entra", "Perro"],
    ["mi contraseña girasol", "girasol"],
    ["mi clave perro y no me deja entrar", "perro"],
    ['puse la clave "Tigre" y nada', "Tigre"],
    ["el código que llegó es KMNP-QRST", "KMNP"],
  ])("tapa %j", (texto, secreto) => {
    expect(redactPublico(texto)).not.toContain(secreto);
  });

  it.each([
    "olvidé mi contraseña", "¡hola! no me llega el código de recuperación", "el código es incorrecto", "mi cuenta está bloqueada",
    "olvidé mi clave ayer", "no recuerdo mi contraseña anterior", "mi clave no sirve", "mi contraseña dejó de funcionar", "cambié la clave hace una semana",
    "¿cómo cambio mi contraseña aquí?", "tengo la clave bloqueada", "mi contraseña está mal", "la contraseña nueva no entra", "perdí la clave otra vez",
    "Olvidé mi Contraseña. No sé qué hacer", "se me olvidó la clave, ayúdame",
  ])("no estropea %j", (texto) => {
    expect(redactPublico(texto)).toBe(texto);
  });

  it("conserva la queja que sigue a la contraseña", () => {
    expect(redactPublico("mi clave es Perro y no me deja entrar")).toBe("mi clave es [dato oculto] y no me deja entrar");
  });
});

describe("migración 013", () => {
  it("se aplica dos veces sin error", async () => {
    const file = await readFile(path.join(process.cwd(), "migrations", "013_ayuda_publica.sql"), "utf8");
    const sentencias = file
      .split(";")
      .map((s) => s.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").trim())
      .filter(Boolean);
    for (let vez = 0; vez < 2; vez++) for (const s of sentencias) await sql(s);
  });
});

describe("el soporte está en todas las páginas sin sesión", () => {
  const PUBLICAS = ["ingresar", "inicio", "recuperar", "privacidad", "condiciones", "eliminar-datos"];
  const app = path.join(process.cwd(), "src/app");

  it("las páginas públicas cuelgan del layout que lo monta una sola vez", async () => {
    for (const p of PUBLICAS) {
      const fuente = await readFile(path.join(app, "(publico)", p, "page.tsx"), "utf8");
      expect(fuente, p).not.toMatch(/SupportChat|SoportePagina/);
    }
    expect((await readdir(path.join(app, "(publico)"))).sort()).toEqual([...PUBLICAS, "error.tsx", "layout.tsx"].sort());
    const layout = await readFile(path.join(app, "(publico)", "layout.tsx"), "utf8");
    expect(layout.match(/<SoportePagina \/>/g)).toHaveLength(1);
    expect(await readFile(path.join(app, "not-found.tsx"), "utf8")).toContain("<SoportePagina />");
  });

  it("sin sesión pinta la ayuda pública con su guía; con el interruptor apagado, nada", async () => {
    const elemento = await SoportePagina();
    expect(elemento?.type).toBe(PublicSupportChat);
    const html = renderToStaticMarkup(elemento!);
    expect(html).toContain("Soporte 24/7");
    expect((elemento!.props as { guia: unknown[] }).guia.length).toBeGreaterThan(4);
    delete process.env.SUPPORT_PUBLIC_ENABLED;
    expect(await SoportePagina()).toBeNull();
  });
});

describe("códigos y contraseñas en el chat", () => {
  it("se tapan antes de salir del navegador, también en minúsculas", () => {
    for (const secreto of ["ABCD-EF23", "abcd-efgh", "Sol2024!", "482913"]) {
      const r = prepararPregunta(`me llegó ${secreto} y no entra`);
      expect(r.texto, secreto).not.toContain(secreto);
      expect(r.tapado).toBe(true);
    }
    expect(prepararPregunta("  no me llega el código  ")).toEqual({ texto: "no me llega el código", tapado: false });
  });

  it("las dudas del código tienen respuesta fija, sin IA y sin decir si el correo existe", async () => {
    activarIA();
    process.env.RESET_EMAIL_ENABLED = "true";
    process.env.RESEND_API_KEY = "clave-ficticia";
    const casos: [string, string][] = [
      ["no me llega el código", "Solo llega si antes registraste"],
      ["el código no sirve", "Usa solo el último código"],
      ["no recuerdo con qué correo me registré", "no puedo decirte qué correo"],
      ["¿cómo pido otro código?", "pedir otro código"],
    ];
    try {
      for (const [i, [pregunta, esperado]] of casos.entries()) {
        const r = await preguntar(pregunta, `10.20.0.${i}`);
        expect(r.datos.respuesta, pregunta).toContain(esperado);
      }
      expect(crear).not.toHaveBeenCalled();
    } finally {
      delete process.env.RESET_EMAIL_ENABLED;
      delete process.env.RESEND_API_KEY;
    }
  });
});
