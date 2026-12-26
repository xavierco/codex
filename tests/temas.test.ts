import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sesion = vi.hoisted(() => ({ token: "", galletas: new Map<string, string>() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (n === "odonto_sesion" ? (sesion.token ? { value: sesion.token } : undefined) : sesion.galletas.has(n) ? { value: sesion.galletas.get(n)! } : undefined),
    set: (n: string, v: string) => void sesion.galletas.set(n, v),
    delete: (n: string) => void sesion.galletas.delete(n),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRIGE ${u}`); }, notFound: () => { throw new Error("NO EXISTE"); }, useRouter: () => ({ refresh: () => {} }), usePathname: () => "/" }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
// Son componentes asíncronos ajenos al tema: el render estático de la prueba no los admite.
vi.mock("@/components/EmailReminder", () => ({ default: () => null }));
vi.mock("@/components/AvisoTemporal", () => ({ default: () => null }));

import CashPage from "@/app/(app)/caja/page";
import AgendaPage from "@/app/(app)/page";
import { modoAction, setTemaAction } from "@/app/actions";
import { createSession, insertUser, setupClinic, userBySession } from "@/lib/accounts";
import { createAppointment } from "@/lib/appointments";
import { createCharge } from "@/lib/billing";
import type { User } from "@/lib/core";
import { closeDb, sql, transaction } from "@/lib/db";
import { saveAutoRate } from "@/lib/rates";
import { setSessionCookie } from "@/lib/session";
import { guardarTema, temaDeClinica } from "@/lib/tema";
import { temaActual } from "@/lib/tema-actual";
import { COOKIE_MODO, COOKIE_TEMA, temaConModo, TEMAS } from "@/lib/temas";

const HOY = "2026-12-25";
let duenoToken = "";
let dueno: User;
let asistente: { token: string; user: User };
let asistencial: { token: string; user: User };

const html = (nodo: unknown) => renderToStaticMarkup(createElement(Fragment, null, nodo as never));
const agenda = async () => html(await AgendaPage({ searchParams: Promise.resolve({}) }));
const caja = async () => html(await CashPage({ searchParams: Promise.resolve({}) }));
const como = (token: string) => { sesion.token = token; };
const elegir = (tema: string) => { const f = new FormData(); f.set("tema", tema); return setTemaAction({}, f); };

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${HOY}T14:00:00Z`) });
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  const id = await setupClinic("Consultorio Temas", "", { fullName: "Dra. Tema", username: "dueno", password: "clave-larga-1" });
  duenoToken = await createSession(id);
  dueno = (await userBySession(duenoToken))!;
  const otro = async (role: "asistente" | "asistencial", username: string) => {
    const uid = await transaction((q) => insertUser(q, dueno.clinicId, role, { fullName: `Persona ${username}`, username, password: "clave-larga-1" }));
    const token = await createSession(uid);
    return { token, user: (await userBySession(token))! };
  };
  asistente = await otro("asistente", "asiste");
  asistencial = await otro("asistencial", "clinico");
  await saveAutoRate({ day: HOY, rate: "948.96640000" });
  await createAppointment(dueno, { newPatient: { full_name: "Paciente Inventado", phone: "04140000000" } }, { date: HOY, time: "15:00", minutes: 30, reason: "Control" });
  const [p] = await sql<{ id: string }>("select id from patients where clinic_id = $1", [dueno.clinicId]);
  await createCharge(dueno, { patientId: p.id, rate: "948,9664", items: [{ name: "Consulta", usd: "77" }] });
}, 60_000);

afterAll(async () => {
  vi.useRealTimers();
  await closeDb();
});

beforeEach(async () => {
  como(duenoToken);
  sesion.galletas.clear();
  await sql("update clinics set theme = null");
});

describe("la Agenda no muestra respuestas de WhatsApp", () => {
  it("con una respuesta pendiente no pinta la sección ni el aviso, en ningún tema", async () => {
    await sql(
      "insert into wa_inbound (id, clinic_id, event_key, from_phone, intent, action, needs_review) values ('rev-1', $1, 'ev-rev-1', '584140000000', 'unknown', 'no_review', true)",
      [dueno.clinicId],
    );
    for (const { id } of TEMAS) {
      await guardarTema(dueno, id);
      const pagina = await agenda();
      expect(pagina).not.toContain('id="revisar"');
      expect(pagina).not.toContain("por revisar");
    }
    await sql("delete from wa_inbound where id = 'rev-1'");
  });
});

describe("lista cerrada y permiso", () => {
  it("sin elegir nada es White", async () => {
    expect(await temaDeClinica(dueno.clinicId)).toBe("white");
    expect(await temaActual()).toBe("white");
    expect(await agenda()).not.toContain("agenda-tema");
  });

  it("guarda cada tema de la lista y lo anota en la auditoría; White queda vacío", async () => {
    for (const { id } of TEMAS) {
      await guardarTema(dueno, id);
      expect(await temaDeClinica(dueno.clinicId)).toBe(id);
    }
    await guardarTema(dueno, "white");
    expect((await sql<{ theme: string | null }>("select theme from clinics where id = $1", [dueno.clinicId]))[0].theme).toBeNull();
    const filas = await sql("select 1 from audit_log where clinic_id = $1 and action = 'tema_guardado'", [dueno.clinicId]);
    expect(filas.length).toBeGreaterThanOrEqual(TEMAS.length);
  });

  it("rechaza lo que no está en la lista, también en la base", async () => {
    for (const malo of ["azul", "", "Black", "<script>", "black'; --"]) await expect(guardarTema(dueno, malo)).rejects.toThrow("Elija un tema de la lista.");
    await expect(sql("update clinics set theme = 'azul'")).rejects.toThrow();
    expect((await elegir("azul")).error).toBe("Elija un tema de la lista.");
  });

  it("solo dueño y Admin: ni la asistente ni el médico Asistencial", async () => {
    for (const persona of [asistente, asistencial]) {
      await expect(guardarTema(persona.user, "black")).rejects.toThrow();
      como(persona.token);
      await expect(elegir("black")).rejects.toThrow("REDIRIGE /pacientes");
    }
    expect(await temaDeClinica(dueno.clinicId)).toBe("white");
    await expect(guardarTema({ ...dueno, role: "admin" }, "menta")).resolves.toBe("menta");
  });
});

describe("la cookie de las páginas sin sesión", () => {
  it("se pone al guardar y al entrar, con solo el nombre del tema; White la quita", async () => {
    expect((await elegir("vivo")).ok).toBe("Apariencia guardada.");
    expect(sesion.galletas.get(COOKIE_TEMA)).toBe("vivo");
    sesion.galletas.clear();
    await setSessionCookie(asistente.token);
    expect(sesion.galletas.get(COOKIE_TEMA)).toBe("vivo");
    await elegir("white");
    expect(sesion.galletas.has(COOKIE_TEMA)).toBe(false);
  });

  it("sin sesión manda la cookie; un valor raro es White", async () => {
    como("");
    sesion.galletas.set(COOKIE_TEMA, "black");
    expect(await temaActual()).toBe("black");
    sesion.galletas.set(COOKIE_TEMA, "otro");
    expect(await temaActual()).toBe("white");
  });
});

describe("claro u oscuro, de cada equipo", () => {
  it("oscuro es Black; claro el del consultorio, o White si ese es Black; sin elección manda el consultorio", () => {
    for (const { id } of TEMAS) {
      expect(temaConModo(id, undefined)).toBe(id);
      expect(temaConModo(id, "raro")).toBe(id);
      expect(temaConModo(id, "oscuro")).toBe("black");
      expect(temaConModo(id, "claro")).toBe(id === "black" ? "white" : id);
    }
  });

  it("lo cambia cualquiera, también sin sesión; solo deja su cookie y no toca el consultorio", async () => {
    await guardarTema(dueno, "vivo");
    const antes = await sql("select count(*)::int as n from audit_log");
    for (const token of [asistente.token, asistencial.token, ""]) {
      como(token);
      sesion.galletas.clear();
      sesion.galletas.set(COOKIE_TEMA, "vivo");
      await modoAction("oscuro");
      expect(sesion.galletas.get(COOKIE_MODO)).toBe("oscuro");
      expect(await temaActual()).toBe("black");
      await modoAction("claro");
      expect(await temaActual()).toBe("vivo");
    }
    expect(await temaDeClinica(dueno.clinicId)).toBe("vivo");
    expect(await sql("select count(*)::int as n from audit_log")).toEqual(antes);
  });

  it("un valor fuera de la lista no se guarda ni cambia nada", async () => {
    for (const malo of ["", "Oscuro", "black", "<script>"]) await modoAction(malo);
    expect(sesion.galletas.has(COOKIE_MODO)).toBe(false);
    sesion.galletas.set(COOKIE_MODO, "morado");
    expect(await temaActual()).toBe("white");
  });

  it("entrar respeta la elección; al guardar la apariencia se ve lo guardado", async () => {
    await modoAction("oscuro");
    await setSessionCookie(duenoToken);
    expect(await temaActual()).toBe("black");
    expect((await elegir("menta")).ok).toBe("Apariencia guardada.");
    expect(sesion.galletas.has(COOKIE_MODO)).toBe(false);
    expect(await temaActual()).toBe("menta");
  });
});

describe("Agenda y Caja con tema", () => {
  it.each(TEMAS.filter((t) => t.id !== "white").map((t) => t.id))("%s: la Agenda no lleva montos ni tasa", async (tema) => {
    await guardarTema(dueno, tema);
    const h = await agenda();
    expect(h).toContain("agenda-tema");
    expect(h).toContain("Paciente Inventado");
    expect(h).toContain('href="/caja/cobrar"');
    for (const dinero of ["USD", "Bs.", "77,00", "948,9664", "Recibido", "Por cobrar", "Nuevo cobro"]) expect(h).not.toContain(dinero);
  });

  it("la asistente sigue sin ver totales", async () => {
    await guardarTema(dueno, "black");
    como(asistente.token);
    const h = await caja();
    expect(h).not.toContain("Recibido hoy");
    expect(h).not.toContain("Cobros del último mes");
    expect(h).not.toMatch(/Por cobrar · USD/);
  });
});

describe("impresión en claro", () => {
  const css = readFileSync(fileURLToPath(new URL("../src/app/temas.css", import.meta.url)), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

  it("todo lo que pinta un tema va dentro de @media screen", () => {
    const corte = css.indexOf("@media screen {");
    expect(corte).toBeGreaterThan(0);
    expect(css.slice(0, corte)).not.toContain("data-tema");
    // El bloque de pantalla llega hasta el final: no queda nada de tema fuera de él.
    let nivel = 0, fin = -1;
    for (let i = css.indexOf("{", corte); i < css.length; i++) {
      if (css[i] === "{") nivel++;
      else if (css[i] === "}" && --nivel === 0) { fin = i; break; }
    }
    expect(fin).toBeGreaterThan(0);
    expect(css.slice(fin + 1).trim()).toBe("");
  });

  it("White no tiene reglas de tema", () => {
    expect(css).not.toContain('data-tema="white"');
  });
});
