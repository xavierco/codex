import { readdirSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setupAction, contactAction } from "@/app/actions";
import SetupPage from "@/app/(publico)/inicio/page";
import EmailReminder from "@/components/EmailReminder";
import { addAssistant, contactoDe, guardarContacto, login, userBySession } from "@/lib/accounts";
import { deriveKey, newSalt, restoreBackup, writeBackup } from "@/lib/backup-format";
import { ACEPTO_WHATSAPP, movilTitular } from "@/lib/contacto";
import type { User } from "@/lib/core";
import { closeDb, sql, transaction } from "@/lib/db";
import { currentUser, requireUser } from "@/lib/session";
import { sendMessage } from "@/lib/support/chat";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (a: string) => { throw new Error(`redirige ${a}`); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/session", () => ({ currentUser: vi.fn(), requireUser: vi.fn(), setSessionCookie: vi.fn(), takeSessionCookie: vi.fn(), sessionToken: vi.fn(), correoPospuesto: vi.fn(async () => false) }));
const crear = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error {
    status = 500;
  }
  return { default: class { static APIError = APIError; messages = { create: crear }; } };
});

const password = "clave-de-prueba-1";
let root: string;
let titular: User, asistente: User;
const form = (valores: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(valores)) f.append(k, v);
  return f;
};
const alta = { clinic: "Consultorio Contacto", rif: "", title: "Dra.", specialty: "Odontología general", full_name: "Dra Contacto", username: "titular", password, password2: password, phone_prefix: "58", phone: "0414-1234567", email: "dra@ejemplo.test" };
const fila = async (id: string) => (await sql<{ phone: string | null; wa_soporte_at: Date | null; wa_soporte_texto: string | null; email: string | null }>("select phone, wa_soporte_at, wa_soporte_texto, email from users where id=$1", [id]))[0];
const tarjeta = async (u: User) => {
  const nodo = await EmailReminder({ user: u });
  return nodo ? renderToStaticMarkup(nodo) : "";
};

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  delete process.env.RESEND_API_KEY;
  delete process.env.RESET_EMAIL_ENABLED;
  root = await mkdtemp(path.join(tmpdir(), "contacto-"));
  await sql("select 1");
}, 60_000);

afterAll(async () => {
  for (const v of ["RESET_EMAIL_ENABLED", "RESET_EMAIL_OUTBOX", "SUPPORT_AI_ENABLED", "ANTHROPIC_API_KEY"]) delete process.env[v];
  await closeDb();
  await rm(root, { recursive: true, force: true });
});

describe("móvil del titular", () => {
  it.each([
    ["58", "0414-1234567", "+584141234567"],
    ["58", "414 1234567", "+584141234567"],
    ["58", "+58 (414) 123.45.67", "+584141234567"],
    ["58", "584141234567", "+584141234567"],
    ["57", "300 1234567", "+573001234567"],
    ["58", "+57 300 1234567", "+573001234567"],
    ["58", "0212-1234567", null],
    ["58", "3001234567", null],
    ["57", "0414-1234567", null],
    ["58", "+1 202 555 0100", null],
    ["58", "0414-12345", null],
    ["58", "hola", null],
    ["1", "2025550100", null],
  ])("+%s «%s» → %s", (prefijo, numero, esperado) => {
    expect(movilTitular(prefijo, numero)).toBe(esperado);
  });
});

describe("crear el consultorio (servidor, sin contar con el navegador)", () => {
  it.each([
    [{ phone: "" }, "phone", "teléfono móvil"],
    [{ phone: "0212-1234567" }, "phone", "móvil válido"],
    [{ email: "" }, "email", "el correo"],
    [{ email: "sin-arroba" }, "email", "correo válido"],
    [{ title: "" }, "title", "trato"],
    [{ specialty: "" }, "specialty", "especialidad"],
    [{ full_name: "" }, "name", "nombre y apellido"],
    [{ username: "" }, "username", "usuario"],
    [{ clinic: "" }, "clinic", "consultorio"],
  ])("con %j no crea nada y marca ese campo", async (cambio, campo, mensaje) => {
    const r = await setupAction({}, form({ ...alta, ...cambio }));
    expect(Object.keys(r.campos ?? {})).toEqual([campo]);
    expect(r.campos![campo]).toContain(mensaje);
    expect(await sql("select 1 from users")).toHaveLength(0);
    expect(await sql("select 1 from clinics")).toHaveLength(0);
  });

  it("los dos campos son obligatorios también en la pantalla, con el consentimiento sin marcar", async () => {
    const html = renderToStaticMarkup(await SetupPage());
    for (const campo of ['name="phone"', 'name="email"']) expect(html).toMatch(new RegExp(`<input[^>]*${campo}[^>]*required|<input[^>]*required[^>]*${campo}`));
    expect(html).toContain("Los usamos para recuperar tu acceso y avisarte de tus solicitudes de soporte.");
    expect(html).toContain(ACEPTO_WHATSAPP);
    expect(html).not.toMatch(/name="whatsapp_soporte"[^>]*checked/);
  });

  it("con el correo apagado se crea igual, con el teléfono en formato internacional y sin consentimiento", async () => {
    await expect(setupAction({}, form(alta))).rejects.toThrow("redirige /");
    titular = (await userBySession(await login("titular", password)))!;
    expect(await fila(titular.id)).toEqual({ phone: "+584141234567", wa_soporte_at: null, wa_soporte_texto: null, email: null });
    expect(await sql("select 1 from clinics where phone is not null")).toHaveLength(0); // el del consultorio no se toca
    expect(await tarjeta(titular)).toBe(""); // sin correo en la app no hay nada más que pedir
  });

  it("si el envío del código falla, la cuenta queda creada y la tarjeta sigue pidiendo el correo", async () => {
    await sql("delete from sessions");
    await sql("delete from users");
    await sql("delete from clinics");
    process.env.RESET_EMAIL_ENABLED = "true";
    process.env.RESET_EMAIL_OUTBOX = root; // una carpeta: el envío falla
    process.env.DEMO_MODE = "";
    await expect(setupAction({}, form({ ...alta, whatsapp_soporte: "on" }))).rejects.toThrow();
    delete process.env.DEMO_MODE;
    titular = (await userBySession(await login("titular", password)))!;
    expect(await fila(titular.id)).toMatchObject({ email: null, wa_soporte_texto: ACEPTO_WHATSAPP, wa_soporte_at: expect.anything() });
    expect(await tarjeta(titular)).toContain("Registra tu correo");
  });
});

describe("cuentas que ya existen y Ajustes", () => {
  it("la tarjeta pide lo que falta, con «Ahora no»; a la asistente como recomendado", async () => {
    await addAssistant(titular, { fullName: "Asistente Contacto", username: "asis", password });
    await sql("update users set must_change=false where username='asis'"); // ya cambió la inicial
    asistente = (await userBySession(await login("asis", password)))!;
    const html = await tarjeta(asistente);
    expect(html).toContain("Completa tu correo y tu teléfono");
    expect(html).toContain("Son recomendados, no obligatorios.");
    expect(html).toContain("Ahora no");
    expect(await tarjeta(titular)).not.toContain("Son recomendados");
  });

  it("añadir o cambiar el teléfono no pide contraseña; al odontólogo no le puede quedar vacío y a la asistente sí", async () => {
    const base = { prefijo: "58", telefono: "0412-0000001", whatsapp: false };
    await guardarContacto(titular, base);
    expect((await contactoDe(titular.id)).phone).toBe("+584120000001");
    await expect(guardarContacto(titular, { ...base, telefono: "" })).rejects.toThrow("móvil válido");
    await expect(guardarContacto(titular, { ...base, telefono: "123" })).rejects.toThrow("móvil válido");
    await guardarContacto(asistente, { ...base, telefono: "" });
    expect((await contactoDe(asistente.id)).phone).toBeNull();
  });

  it("consentimiento: se guarda con fecha y texto, se conserva y se puede quitar", async () => {
    vi.mocked(requireUser).mockResolvedValue(titular);
    const datos = { phone_prefix: "58", phone: "0414-1234567" };
    const antes = (await fila(titular.id)).wa_soporte_at;
    expect(await contactAction({}, form({ ...datos, whatsapp_soporte: "on" }))).toEqual({ ok: "Guardado." });
    const aceptado = (await fila(titular.id)).wa_soporte_at;
    expect(aceptado).not.toEqual(antes);
    await contactAction({}, form({ ...datos, whatsapp_soporte: "on" }));
    expect((await fila(titular.id)).wa_soporte_at).toEqual(aceptado); // mismo número: la fecha no cambia
    await contactAction({}, form(datos));
    expect(await fila(titular.id)).toMatchObject({ wa_soporte_at: null, wa_soporte_texto: null, phone: "+584141234567" });
    await contactAction({}, form({ ...datos, phone: "0424-7654321", whatsapp_soporte: "on" }));
    expect(await fila(titular.id)).toMatchObject({ phone: "+584247654321", wa_soporte_texto: ACEPTO_WHATSAPP });
  });

  it("ni el teléfono ni el correo llegan a la IA, a la bitácora ni a la solicitud", async () => {
    process.env.SUPPORT_AI_ENABLED = "true";
    process.env.ANTHROPIC_API_KEY = "clave-ficticia";
    crear.mockResolvedValue({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ entrada: "x", escalar: true, motivo: "falla", pregunta: "" }) }] });
    await sql("update users set email='privado@ejemplo.test' where id=$1", [titular.id]);
    vi.mocked(currentUser).mockResolvedValue(titular);
    await sendMessage(titular, null, "la caja no abre y me sale un aviso rojo al entrar en Caja");
    const todo = JSON.stringify([crear.mock.calls, await sql("select summary from support_tickets"), await sql("select * from audit_log"), await sql("select body from support_messages")]);
    expect(crear).toHaveBeenCalled();
    expect(todo).not.toContain("4247654321");
    expect(todo).not.toContain("privado@ejemplo.test");
  });
});

describe("respaldo", () => {
  const secreto = "respaldo-de-prueba-1";
  async function volcar(nombre: string) {
    const archivo = path.join(root, nombre);
    const sal = newSalt();
    const key = await deriveKey(secreto, sal);
    await writeBackup(sql, archivo, key, sal);
    return { archivo, key };
  }
  async function restaurar({ archivo, key }: { archivo: string; key: Buffer }) {
    await closeDb(); // base en memoria nueva, con todas las migraciones
    await transaction((q) => restoreBackup(q, archivo, key, readdirSync("migrations")));
    return sql<{ username: string; phone: string | null; wa_soporte_texto: string | null }>("select username, phone, wa_soporte_texto from users order by username");
  }

  it("guarda teléfono y consentimiento, y uno anterior sin esos campos también se restaura", async () => {
    const nuevo = await volcar("nuevo.odb");
    await sql("alter table users drop column phone, drop column wa_soporte_at, drop column wa_soporte_texto");
    const viejo = await volcar("viejo.odb");
    expect((await restaurar(nuevo)).find((u) => u.username === "titular")).toEqual({ username: "titular", phone: "+584247654321", wa_soporte_texto: ACEPTO_WHATSAPP });
    expect(await restaurar(viejo)).toEqual([{ username: "asis", phone: null, wa_soporte_texto: null }, { username: "titular", phone: null, wa_soporte_texto: null }]);
  });
});
