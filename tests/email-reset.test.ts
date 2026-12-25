import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addAssistant, deactivateUser, login, setupClinic, userBySession } from "@/lib/accounts";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import {
  CODIGO_INVALIDO, confirmarCorreo, correoDe, DEMASIADOS, pedirConfirmacion, RESPUESTA_GENERICA, restablecerConCodigo, solicitarRestablecimiento,
} from "@/lib/email-reset";
import { correoActivo } from "@/lib/mail";
import { requestResetAction, resetByEmailAction } from "@/app/email-actions";

const despues = vi.hoisted(() => [] as (() => Promise<void>)[]);
const cookie = vi.hoisted(() => vi.fn());
vi.mock("next/server", () => ({ after: (fn: () => Promise<void>) => despues.push(fn) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "10.1.1.1" }) }));
vi.mock("next/navigation", () => ({ redirect: (a: string) => { throw new Error(`redirige ${a}`); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/session", () => ({ setSessionCookie: cookie, requireUser: vi.fn() }));

const password = "clave-de-prueba-1";
const nueva = "clave-nueva-segura-2";
let root: string;
let buzon: string;
let titular: User;
let asistente: User;
let ip = 0;
const otraIp = () => `10.9.${Math.floor(++ip / 250)}.${ip % 250}`;

type Mensaje = { from: string; to: string[]; reply_to: string; subject: string; text: string; idempotencia: string };
const enviados = async (): Promise<Mensaje[]> => (await readFile(buzon, "utf8")).split("\n").filter(Boolean).map((l) => JSON.parse(l) as Mensaje);
const codigoDe = (m: Mensaje) => m.text.match(/[A-Z0-9]{4}-[A-Z0-9]{4}/)![0];
const ultimoCodigo = async () => codigoDe((await enviados()).at(-1)!);

async function confirmar(user: User, correo: string) {
  await pedirConfirmacion(user, correo, password, otraIp());
  await confirmarCorreo(user, await ultimoCodigo(), otraIp());
}
/** Pide el restablecimiento y ejecuta el envío diferido. */
const pedir = async (correo: string) => (await solicitarRestablecimiento(correo, otraIp()))();
const cambiar = (correo: string, codigo: string, clave = nueva) => restablecerConCodigo(correo, codigo, clave, otraIp());

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  delete process.env.RESEND_API_KEY;
  root = await mkdtemp(path.join(tmpdir(), "odonto-correo-"));
  buzon = path.join(root, "buzon.jsonl");
  await setupClinic("Consultorio Correo", "J-5", { fullName: "Dra Titular", username: "titular", password });
  titular = (await userBySession(await login("titular", password)))!;
  await addAssistant(titular, { fullName: "Asistente Correo", username: "asis", password });
  await sql("update users set must_change=false where username='asis'"); // ya cambió la inicial
  asistente = (await userBySession(await login("asis", password)))!;
}, 60_000);

beforeEach(async () => {
  process.env.RESET_EMAIL_ENABLED = "true";
  process.env.RESET_EMAIL_OUTBOX = buzon;
  delete process.env.RESET_EMAIL_DAILY_LIMIT;
  await writeFile(buzon, "");
  await sql("delete from email_hits");
  await sql("delete from email_codes");
  await sql("update users set email=null, active=true");
  for (const user of [titular, asistente]) {
    const { hashPassword } = await import("@/lib/password");
    await sql("update users set password_hash=$2 where id=$1", [user.id, await hashPassword(password)]);
  }
  despues.length = 0;
  vi.unstubAllGlobals();
});

afterAll(async () => {
  delete process.env.RESET_EMAIL_ENABLED;
  delete process.env.RESET_EMAIL_OUTBOX;
  await closeDb();
  await rm(root, { recursive: true, force: true });
});

describe("bandera y modo de prueba", () => {
  it("apagado por defecto y sin clave no se ofrece", async () => {
    delete process.env.RESET_EMAIL_ENABLED;
    expect(correoActivo()).toBe(false);
    expect((await requestResetAction({}, form({ email: "a@b.com" }))).error).toContain("no está disponible");
    process.env.RESET_EMAIL_ENABLED = "true";
    delete process.env.RESET_EMAIL_OUTBOX;
    expect(correoActivo()).toBe(false);
  });

  it("el modo de prueba no puede activarse en producción", () => {
    process.env.DATABASE_URL = "postgres://x";
    expect(correoActivo()).toBe(false);
    delete process.env.DATABASE_URL;
    const antes = process.env.NODE_ENV;
    vi.stubEnv("NODE_ENV", "production");
    expect(correoActivo()).toBe(false);
    process.env.DEMO_MODE = "1";
    expect(correoActivo()).toBe(true);
    delete process.env.DEMO_MODE;
    vi.unstubAllEnvs();
    expect(process.env.NODE_ENV).toBe(antes);
  });
});

describe("confirmar el correo", () => {
  it("el primero no pide contraseña y no vale hasta confirmar", async () => {
    await pedirConfirmacion(titular, " Dra@Example.com ", "", otraIp());
    expect(await correoDe(titular.id)).toEqual({ correo: null, pendiente: "dra@example.com" });
    const codigo = await ultimoCodigo();
    await writeFile(buzon, "");
    await pedir("dra@example.com"); // sin confirmar: no sale nada
    expect(await enviados()).toHaveLength(0);
    await expect(confirmarCorreo(titular, "AAAA-AAAA", otraIp())).rejects.toThrow(CODIGO_INVALIDO);
    await confirmarCorreo(titular, codigo.toLowerCase().replace("-", " "), otraIp());
    expect(await correoDe(titular.id)).toEqual({ correo: "dra@example.com", pendiente: null });
    await expect(confirmarCorreo(titular, codigo, otraIp())).rejects.toThrow(CODIGO_INVALIDO);
  });

  it("es único sin distinguir mayúsculas, y solo se dice tras demostrar el buzón", async () => {
    await confirmar(titular, "consultorio@example.com");
    await pedirConfirmacion(asistente, "CONSULTORIO@example.com", password, otraIp());
    await expect(confirmarCorreo(asistente, await ultimoCodigo(), otraIp())).rejects.toThrow("ya está en uso");
    expect((await correoDe(asistente.id)).correo).toBeNull();
    await expect(sql("update users set email='Consultorio@Example.com' where id=$1", [asistente.id])).rejects.toThrow();
  });

  it("un correo mal escrito no reemplaza al confirmado", async () => {
    await confirmar(titular, "bueno@example.com");
    await pedirConfirmacion(titular, "errado@example.com", password, otraIp());
    expect((await correoDe(titular.id)).correo).toBe("bueno@example.com");
    await writeFile(buzon, "");
    await pedir("errado@example.com");
    expect(await enviados()).toHaveLength(0);
  });
});

function form(valores: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(valores)) f.append(k, v);
  return f;
}

describe("restablecer", () => {
  it("responde igual exista o no, y envía después de responder", async () => {
    await confirmar(titular, "dra@example.com");
    await writeFile(buzon, "");
    const existe = await requestResetAction({}, form({ email: "dra@example.com" }));
    const no = await requestResetAction({}, form({ email: "nadie@example.com" }));
    expect(existe).toEqual({ ok: RESPUESTA_GENERICA });
    expect(no).toEqual(existe);
    expect(despues).toHaveLength(2);
    expect(await enviados()).toHaveLength(0);
    for (const fn of despues) await fn();
    expect((await enviados()).map((m) => m.to[0])).toEqual(["dra@example.com"]);
  });

  it("flujo completo: usuario y código, cambia la clave, cierra sesiones y equipos y quita el bloqueo", async () => {
    await confirmar(titular, "dra@example.com");
    const vieja = await login("titular", password, 30);
    await sql("insert into webauthn_credentials (id, user_id, public_key, rp_id, name) values ('cred-1', $1, '\\x00', 'x', 'cel')", [titular.id]);
    for (let i = 0; i < 5; i++) await expect(login("titular", "no-es-la-clave")).rejects.toThrow("incorrectos");
    await expect(login("titular", password)).rejects.toThrow("Demasiados intentos");

    await pedir("DRA@example.com");
    const m = (await enviados()).at(-1)!;
    expect(m.from).toBe("Citadent <no-reply@citadent.tech>");
    expect(m.reply_to).toBe("contacto.citadent@gmail.com");
    expect(m.to).toEqual(["dra@example.com"]);
    expect(m.text).toContain("Tu usuario es: titular");
    expect(m.text).not.toMatch(/https?:|www\.|Consultorio Correo/);
    const codigo = codigoDe(m);
    const filas = JSON.stringify(await sql("select * from email_codes"));
    expect(filas).not.toContain(codigo.replace("-", ""));

    const token = (await resetByEmailAction({}, form({ email: "dra@example.com", code: codigo, password: nueva, password2: nueva })).catch((e: Error) => e.message));
    expect(token).toBe("redirige /");
    const sesion = cookie.mock.calls.at(-1)![0] as string;
    expect((await userBySession(sesion))?.id).toBe(titular.id);
    expect(await userBySession(vieja)).toBeNull();
    expect(await sql("select 1 from webauthn_credentials where user_id=$1", [titular.id])).toHaveLength(0);
    expect(await userBySession(await login("titular", nueva))).toBeTruthy();
    await expect(login("titular", password)).rejects.toThrow("incorrectos");
  });

  it("el código usado no sirve otra vez", async () => {
    await confirmar(titular, "dra@example.com");
    await pedir("dra@example.com");
    const codigo = await ultimoCodigo();
    await cambiar("dra@example.com", codigo);
    await expect(cambiar("dra@example.com", codigo, "otra-clave-3333")).rejects.toThrow(CODIGO_INVALIDO);
  });

  it("vence a los 15 minutos", async () => {
    await confirmar(titular, "dra@example.com");
    await pedir("dra@example.com");
    const [{ minutos }] = await sql<{ minutos: number }>("select extract(epoch from expires_at - now())::int / 60 as minutos from email_codes");
    expect(minutos).toBeGreaterThanOrEqual(14);
    expect(minutos).toBeLessThanOrEqual(15);
    await sql("update email_codes set expires_at = now() - interval '1 second'");
    await expect(cambiar("dra@example.com", await ultimoCodigo())).rejects.toThrow(CODIGO_INVALIDO);
  });

  it("tras 5 intentos fallidos el código muere, con el mismo mensaje", async () => {
    await confirmar(titular, "dra@example.com");
    await pedir("dra@example.com");
    for (let i = 0; i < 5; i++) await expect(cambiar("dra@example.com", "AAAA-AAAA")).rejects.toThrow(CODIGO_INVALIDO);
    await expect(cambiar("dra@example.com", await ultimoCodigo())).rejects.toThrow(CODIGO_INVALIDO);
    await expect(cambiar("nadie@example.com", "AAAA-AAAA")).rejects.toThrow(CODIGO_INVALIDO);
  });

  it("pedir otro invalida el anterior, y el de una cuenta no sirve en otra", async () => {
    await confirmar(titular, "dra@example.com");
    await confirmar(asistente, "asis@example.com");
    await pedir("dra@example.com");
    const primero = await ultimoCodigo();
    await pedir("dra@example.com");
    const segundo = await ultimoCodigo();
    await expect(cambiar("dra@example.com", primero)).rejects.toThrow(CODIGO_INVALIDO);
    await expect(cambiar("asis@example.com", segundo)).rejects.toThrow(CODIGO_INVALIDO);
    await cambiar("dra@example.com", segundo);
  });

  it("dos consumos a la vez: solo uno cambia la clave", async () => {
    await confirmar(titular, "dra@example.com");
    await pedir("dra@example.com");
    const codigo = await ultimoCodigo();
    const r = await Promise.allSettled([cambiar("dra@example.com", codigo, "primera-clave-1"), cambiar("dra@example.com", codigo, "segunda-clave-2")]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason.message).toBe(CODIGO_INVALIDO);
  });

  it("una clave corta se rechaza sin gastar el código; la cuenta desactivada no recibe nada", async () => {
    await confirmar(asistente, "asis@example.com");
    await pedir("asis@example.com");
    const codigo = await ultimoCodigo();
    await expect(cambiar("asis@example.com", codigo, "corta")).rejects.toThrow("al menos 8");
    await cambiar("asis@example.com", codigo);
    await deactivateUser(titular, asistente.id);
    expect((await correoDe(asistente.id)).correo).toBeNull();
    await writeFile(buzon, "");
    await pedir("asis@example.com");
    expect(await enviados()).toHaveLength(0);
  });
});

describe("límites", () => {
  it("5 pedidos por correo, exista o no", async () => {
    for (const correo of ["nadie@example.com", "otro@example.com"]) {
      for (let i = 0; i < 5; i++) await solicitarRestablecimiento(correo, otraIp());
      await expect(solicitarRestablecimiento(correo, otraIp())).rejects.toThrow(DEMASIADOS);
    }
    expect(JSON.stringify(await sql("select * from email_hits"))).not.toContain("nadie@example.com");
  });

  it("15 pedidos y 20 intentos por IP", async () => {
    for (let i = 0; i < 15; i++) await solicitarRestablecimiento(`p${i}@example.com`, "10.5.5.5");
    await expect(solicitarRestablecimiento("p99@example.com", "10.5.5.5")).rejects.toThrow(DEMASIADOS);
    for (let i = 0; i < 20; i++) await expect(restablecerConCodigo("x@example.com", "AAAA-AAAA", nueva, "10.5.5.6")).rejects.toThrow(CODIGO_INVALIDO);
    await expect(restablecerConCodigo("x@example.com", "AAAA-AAAA", nueva, "10.5.5.6")).rejects.toThrow(DEMASIADOS);
  }, 30_000);

  it("el tope diario de envíos deja de enviar sin cambiar la respuesta", async () => {
    await confirmar(titular, "dra@example.com");
    await sql("delete from email_hits");
    await writeFile(buzon, "");
    process.env.RESET_EMAIL_DAILY_LIMIT = "1";
    await pedir("dra@example.com");
    await pedir("dra@example.com");
    expect(await enviados()).toHaveLength(1);
    expect(await requestResetAction({}, form({ email: "dra@example.com" }))).toEqual({ ok: RESPUESTA_GENERICA });
    await expect(pedirConfirmacion(titular, "z@example.com", password, otraIp())).rejects.toThrow("No se pudo enviar");
  });
});

describe("Resend", () => {
  const conResend = (respuesta: () => Promise<Response>) => {
    delete process.env.RESET_EMAIL_OUTBOX;
    process.env.RESEND_API_KEY = "re_ficticia";
    const falso = vi.fn<(url: string, opciones: RequestInit) => Promise<Response>>(respuesta);
    vi.stubGlobal("fetch", falso);
    return falso;
  };
  const limpiar = () => delete process.env.RESEND_API_KEY;

  it("envía el formato de la API, y reintenta una vez con la misma clave de idempotencia", async () => {
    await confirmar(titular, "dra@example.com");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const falso = conResend(async () => new Response("{}", { status: 500 }));
    await pedir("dra@example.com");
    expect(falso).toHaveBeenCalledTimes(2);
    const [url, opciones] = falso.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    const cabeceras = opciones.headers as Record<string, string>;
    expect(cabeceras.Authorization).toBe("Bearer re_ficticia");
    expect(cabeceras["User-Agent"]).toBeTruthy();
    expect(cabeceras["Idempotency-Key"]).toMatch(/^restablecer-/);
    expect((falso.mock.calls[1][1].headers as Record<string, string>)["Idempotency-Key"]).toBe(cabeceras["Idempotency-Key"]);
    expect(opciones.signal).toBeInstanceOf(AbortSignal);
    expect(Object.keys(JSON.parse(opciones.body as string)).sort()).toEqual(["attachments", "from", "headers", "html", "reply_to", "subject", "text", "to"]);
    const registro = JSON.stringify(log.mock.calls);
    expect(registro).toContain("500");
    expect(registro).not.toMatch(/dra@|re_ficticia|[A-Z0-9]{4}-[A-Z0-9]{4}/);
    log.mockRestore();
    limpiar();
  });

  it("un rechazo o una caída no rompe la respuesta; al confirmar sí avisa y borra el código", async () => {
    await confirmar(titular, "dra@example.com");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const rechazo = conResend(async () => new Response("{}", { status: 403 }));
    expect(await requestResetAction({}, form({ email: "dra@example.com" }))).toEqual({ ok: RESPUESTA_GENERICA });
    for (const fn of despues) await fn();
    expect(rechazo).toHaveBeenCalledTimes(1);
    conResend(() => Promise.reject(new TypeError("sin red")));
    await expect(pedirConfirmacion(titular, "nuevo@example.com", password, otraIp())).rejects.toThrow("No se pudo enviar");
    expect(await correoDe(titular.id)).toEqual({ correo: "dra@example.com", pendiente: null });
    log.mockRestore();
    limpiar();
  });
});

describe("migración 014", () => {
  it("se aplica dos veces sin error", async () => {
    const file = await readFile(path.join(process.cwd(), "migrations", "014_correo.sql"), "utf8");
    const sentencias = file
      .split(";")
      .map((s) => s.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").trim())
      .filter(Boolean);
    for (let vez = 0; vez < 2; vez++) for (const s of sentencias) await sql(s);
  });
});
