import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addAssistant, deactivateUser, login, userBySession } from "@/lib/accounts";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { confirmarCorreo, pedirConfirmacion } from "@/lib/email-reset";
import { COOKIE_EQUIPO, marcaDeEquipo, pistaCorreo, pistaDeEquipo, textoPista } from "@/lib/equipo";
import { correoPospuesto, forgetDevice, marcaGuardada, postponeEmail, setSessionCookie, takeSessionCookie } from "@/lib/session";
import { MARCA_MI_CORREO, sendMessage } from "@/lib/support/chat";
import { preguntaMiCorreo, preguntaNoLlega } from "@/lib/support/preguntas";
import { NO_PUEDO_DECIR } from "@/lib/support/public";
import { avisosClave } from "@/components/NewPasswordFields";
import { setupAction } from "@/app/actions";
import { POST as publico } from "@/app/api/soporte/publico/route";

vi.mock("server-only", () => ({}));
const galletas = vi.hoisted(() => new Map<string, { value: string; maxAge?: number; httpOnly?: boolean }>());
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "10.2.2.2" }),
  cookies: async () => ({
    get: (n: string) => (galletas.has(n) ? { value: galletas.get(n)!.value } : undefined),
    set: (n: string, value: string, o: { maxAge?: number; httpOnly?: boolean }) => void galletas.set(n, { value, ...o }),
    delete: (n: string) => void galletas.delete(n),
  }),
}));
vi.mock("next/navigation", () => ({ redirect: (a: string) => { throw new Error(`redirige ${a}`); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));

const crear = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error {
    status = 500;
  }
  return { default: class { static APIError = APIError; messages = { create: crear }; } };
});
const simulada = (json: unknown) => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(json) }] });

const password = "clave-de-prueba-1";
let root: string;
let buzon: string;
let titular: User;
let asistente: User;
let ip = 0;
const otraIp = () => `10.8.${Math.floor(++ip / 250)}.${ip % 250}`;

const mensajes = async () => (await readFile(buzon, "utf8")).split("\n").filter(Boolean).map((l) => JSON.parse(l) as { to: string[]; text: string });
const ultimoCodigo = async () => (await mensajes()).at(-1)!.text.match(/[A-Z0-9]{4}-[A-Z0-9]{4}/)![0];
async function confirmar(user: User, correo: string) {
  await pedirConfirmacion(user, correo, password, otraIp());
  await confirmarCorreo(user, await ultimoCodigo(), otraIp());
}

async function preguntarPublico(texto: string, cookie?: string) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": otraIp() };
  if (cookie) headers.cookie = cookie;
  const res = await publico(new Request("http://localhost/api/soporte/publico", { method: "POST", headers, body: JSON.stringify({ texto }) }));
  return ((await res.json()) as { respuesta: string }).respuesta;
}

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  delete process.env.RESEND_API_KEY;
  root = await mkdtemp(path.join(tmpdir(), "odonto-ronda2-"));
  buzon = path.join(root, "buzon.jsonl");
  await writeFile(buzon, "");
  process.env.RESET_EMAIL_ENABLED = "true";
  process.env.RESET_EMAIL_OUTBOX = buzon;
  process.env.SUPPORT_PUBLIC_ENABLED = "true";
  process.env.SUPPORT_PUBLIC_TRUST_PROXY = "true";
  await sql("select 1"); // migraciones antes de la primera prueba
}, 60_000);

afterAll(async () => {
  for (const v of ["RESET_EMAIL_ENABLED", "RESET_EMAIL_OUTBOX", "SUPPORT_PUBLIC_ENABLED", "SUPPORT_PUBLIC_TRUST_PROXY", "SUPPORT_AI_ENABLED", "ANTHROPIC_API_KEY"]) delete process.env[v];
  await closeDb();
  await rm(root, { recursive: true, force: true });
});

const form = (valores: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(valores)) f.append(k, v);
  return f;
};
const alta = { clinic: "Consultorio Ronda", rif: "", title: "Dra.", specialty: "Ortodoncia", email: "ronda@ejemplo.test", full_name: "Dra Ronda", username: "titular", password, password2: password, phone: "0414-1234567" };

describe("primer arranque con correo", () => {
  it("un correo mal escrito no crea la cuenta", async () => {
    expect((await setupAction({}, form({ ...alta, email: "sin-arroba" }))).campos?.email).toContain("correo válido");
    expect(await sql("select 1 from users")).toHaveLength(0);
  });

  it("crea la cuenta, manda el código con el flujo de siempre y lleva a confirmarlo", async () => {
    await expect(setupAction({}, form({ ...alta, email: "info@gmail.com" }))).rejects.toThrow("redirige /ajustes#cuenta");
    expect((await mensajes()).at(-1)!.to).toEqual(["info@gmail.com"]);
    titular = (await userBySession(await login("titular", password)))!;
    expect(await sql("select 1 from users where email is not null")).toHaveLength(0); // falta confirmar
    await addAssistant(titular, { fullName: "Asistente Ronda", username: "asis", password });
    await sql("update users set must_change=false where username='asis'"); // ya cambió la inicial
    asistente = (await userBySession(await login("asis", password)))!;
  });
});

describe("pista del correo", () => {
  it.each([
    ["informo@gmail.com", "in***o@gmail.com"],
    ["infoo@gmail.com", "in***o@gmail.com"],
    ["info@gmail.com", "i***@gmail.com"],
    ["a@x.co", "a***@x.co"],
    ["maria.perez@clinica.com.ve", "ma***z@clinica.com.ve"],
  ])("%s -> %s", (correo, pista) => expect(pistaCorreo(correo)).toBe(pista));

  it("ingresar deja la cookie sin el correo; salir la conserva; «No es mi cuenta» la borra", async () => {
    galletas.clear();
    await setSessionCookie(await login("titular", password, 30), 30);
    const marca = galletas.get(COOKIE_EQUIPO)!;
    expect(marca.httpOnly).toBe(true);
    expect(marca.maxAge).toBe(90 * 86_400);
    expect(marca.value).not.toContain("@");
    expect(marca.value.startsWith(`${titular.id}.`)).toBe(true);
    await takeSessionCookie();
    expect(await marcaGuardada()).toBe(marca.value);
    await setSessionCookie(await login("asis", password));
    expect((await marcaGuardada())!.startsWith(`${asistente.id}.`)).toBe(true); // vale la última
    await forgetDevice();
    expect(await marcaGuardada()).toBeUndefined();
  });

  it("solo con firma válida y cuenta activa", async () => {
    await sql("update users set email='informo@gmail.com' where id=$1", [titular.id]);
    const buena = await marcaDeEquipo(titular.id);
    expect(await pistaDeEquipo(buena)).toEqual({ pista: "in***o@gmail.com" });
    const firmaDeOtro = (await marcaDeEquipo(asistente.id)).split(".")[1];
    for (const mala of [undefined, "", titular.id, `${titular.id}.falsa`, `${titular.id}.${firmaDeOtro}`, `${buena}.x`, "usr-inventado.abc"]) {
      expect(await pistaDeEquipo(mala)).toBeNull();
    }
    expect(await pistaDeEquipo(await marcaDeEquipo(asistente.id))).toEqual({ pista: null });
    expect(textoPista({ pista: null })).toContain("no tiene correo confirmado");
    const otra = await marcaDeEquipo(asistente.id);
    await deactivateUser(titular, asistente.id);
    expect(await pistaDeEquipo(otra)).toBeNull();
    await sql("update users set active=true where id=$1", [asistente.id]);
  });

  it("«Ahora no» vale para esa sesión; otro ingreso vuelve a recordar", async () => {
    galletas.clear();
    await setSessionCookie(await login("titular", password));
    expect(await correoPospuesto()).toBe(false);
    await postponeEmail();
    expect(await correoPospuesto()).toBe(true);
    await setSessionCookie(await login("titular", password));
    expect(await correoPospuesto()).toBe(false);
  });
});

describe("«no me llega el código»", () => {
  it.each([
    "¿por qué no me llega el correo con el código?", "no me llega el código", "no llega el correo", "no recibo nada",
    "el código no me llegó", "no me ha llegado el correo", "no he recibido el mensaje", "nunca me llegó el código",
  ])("reconoce %j", (q) => {
    expect(preguntaNoLlega(q)).toBe(true);
    expect(preguntaMiCorreo(q)).toBe(true);
  });

  it.each(["no le llega el recordatorio al paciente", "¿cómo cambio el correo de un paciente?", "¿cómo agendo una cita?", "olvidé mi contraseña"])("no confunde %j", (q) => {
    expect(preguntaMiCorreo(q)).toBe(false);
  });

  it("público sin IA: los pasos en orden, con el máximo real y sin decir si un correo existe", async () => {
    await sql("update users set email='informo@gmail.com' where id=$1", [titular.id]);
    for (const q of ["no me llega el código", "no llega el correo", "no recibo nada"]) {
      const r = await preguntarPublico(q);
      const orden = ["confirmaste ese correo", "ese mismo correo", "no-reply@citadent.tech", "vence en 15 minutos", "máximo de 5", "contacto.citadent@gmail.com"].map((t) => r.indexOf(t));
      expect(orden.every((v, i) => v >= 0 && (i === 0 || v > orden[i - 1]))).toBe(true);
    }
    const registrado = await preguntarPublico("¿está registrado mi correo informo@gmail.com?");
    const inexistente = await preguntarPublico("¿está registrado mi correo nadie@gmail.com?");
    expect(registrado).toBe(inexistente);
    expect(registrado.startsWith(NO_PUEDO_DECIR)).toBe(true);
    expect(registrado).not.toContain("in***o");
  });

  it("público con IA: ni la pista ni el correo van a la IA, y las direcciones propias no se tapan", async () => {
    process.env.SUPPORT_AI_ENABLED = "true";
    process.env.ANTHROPIC_API_KEY = "clave-ficticia";
    crear.mockReset();
    crear.mockResolvedValue(simulada({ en_tema: true, entrada: "Busca no-reply@citadent.tech o escribe a contacto.citadent@gmail.com, no a otro@x.com." }));
    await sql("update users set email='informo@gmail.com' where id=$1", [titular.id]);
    const cookie = `${COOKIE_EQUIPO}=${await marcaDeEquipo(titular.id)}`;
    const r = await preguntarPublico("olvidé mi contraseña", cookie);
    expect(r).toBe("Busca no-reply@citadent.tech o escribe a contacto.citadent@gmail.com, no a [dato oculto].");
    const enviado = JSON.stringify(crear.mock.calls[0][0]);
    for (const dato of ["in***o", "informo", titular.id]) expect(enviado).not.toContain(dato);
    expect(enviado).toContain("máximo de 5");
    // «No me llega» sale del texto fijo, sin llamar a la IA.
    crear.mockClear();
    expect(await preguntarPublico("no me llega el código", cookie)).toContain("3) Si no lo registraste");
    expect(crear).not.toHaveBeenCalled();
    delete process.env.SUPPORT_AI_ENABLED;
    delete process.env.ANTHROPIC_API_KEY;
  });
});

describe("chat con sesión: estado de su propio correo", () => {
  beforeEach(async () => {
    await sql("delete from support_messages");
    await sql("delete from email_codes");
    await sql("delete from email_hits");
    await sql("update users set email=null");
    process.env.RESET_EMAIL_ENABLED = "true";
  });
  const estado = async (user: User, q = "¿por qué no me llega el código?") => (await sendMessage(user, null, q)).respuesta;

  it("sin registrar, pendiente, confirmado y correo no activo", async () => {
    expect(await estado(titular)).toContain("No tienes ningún correo registrado");
    await pedirConfirmacion(titular, "informo@gmail.com", password, otraIp());
    const pendiente = await estado(titular);
    expect(pendiente).toContain("pendiente de confirmar: in***o@gmail.com");
    expect(pendiente).not.toContain("informo@");
    await confirmarCorreo(titular, await ultimoCodigo(), otraIp());
    const listo = await estado(titular);
    expect(listo).toContain("confirmado: in***o@gmail.com. Si estás usando otro correo, ese es el motivo.");
    expect(listo).toContain("máximo de 5");
    delete process.env.RESET_EMAIL_ENABLED;
    expect(await estado(titular)).toContain("no está activa");
  });

  it("solo la cuenta de la sesión, aunque pregunte por otra o escriba un correo", async () => {
    await confirmar(titular, "informo@gmail.com");
    const r = await estado(asistente, "¿está registrado el correo de la titular informo@gmail.com? no me llega el código del otro usuario");
    expect(r).toContain("No tienes ningún correo registrado");
    expect(r).toContain("Solo puedo informarte sobre tu propia cuenta.");
    expect(r).not.toContain("in***o");
  });

  it("no llama a la IA, y el historial que recibe después no lleva el correo ni el estado", async () => {
    process.env.SUPPORT_AI_ENABLED = "true";
    process.env.ANTHROPIC_API_KEY = "clave-ficticia";
    crear.mockReset();
    crear.mockResolvedValue(simulada({ entrada: "Abre «Citas».", escalar: false, motivo: "" }));
    await confirmar(titular, "informo@gmail.com");
    const primera = await sendMessage(titular, null, "¿está confirmado mi correo de recuperación?");
    expect(primera.respuesta).toContain("in***o@gmail.com");
    expect(crear).not.toHaveBeenCalled();
    await sendMessage(titular, primera.chatId, "¿cómo agendo una cita?");
    const enviado = JSON.stringify(crear.mock.calls[0][0]);
    expect(enviado).toContain(MARCA_MI_CORREO);
    for (const dato of ["in***o", "informo@", "confirmado: "]) expect(enviado).not.toContain(dato);
    delete process.env.SUPPORT_AI_ENABLED;
    delete process.env.ANTHROPIC_API_KEY;
  });
});

describe("avisos de la contraseña repetida", () => {
  const nada = { salioA: false, salioB: false, intento: false, obligatoria: true };
  it("no molesta mientras se escribe el principio", () => {
    expect(avisosClave("Clave-larga", "", nada)).toMatchObject({ primera: "", segunda: "", coinciden: false });
    expect(avisosClave("Clave-larga", "Cla", nada).segunda).toBe("");
    expect(avisosClave("abc", "", nada).primera).toBe("");
  });
  it("avisa al diferir, al salir del campo o al intentar enviar", () => {
    expect(avisosClave("Clave-larga", "Clx", nada).segunda).toBe("Las contraseñas no coinciden.");
    expect(avisosClave("Clave-larga", "Cla", { ...nada, salioB: true }).segunda).toBe("Las contraseñas no coinciden.");
    expect(avisosClave("abc12", "", { ...nada, salioA: true }).primera).toContain("al menos 8");
    expect(avisosClave("abc12", "abc13", { ...nada, intento: true })).toMatchObject({ primera: expect.stringContaining("al menos 8"), segunda: "Las contraseñas no coinciden." });
    expect(avisosClave("", "", { ...nada, intento: true })).toMatchObject({ primera: "Escribe la contraseña.", segunda: "Repite la contraseña." });
    expect(avisosClave("", "", { ...nada, intento: true, obligatoria: false })).toMatchObject({ primera: "", segunda: "" });
  });
  it("señala cuando coinciden", () => {
    expect(avisosClave("Clave-larga", "Clave-larga", nada)).toMatchObject({ segunda: "", coinciden: true });
    expect(avisosClave("corta", "corta", nada).coinciden).toBe(false);
  });
});
