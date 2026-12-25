import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

const sesion = vi.hoisted(() => ({ token: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "odonto_sesion" && sesion.token ? { value: sesion.token } : undefined), set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => {
  const corta = (que: string) => { throw new Error(que); };
  return { redirect: (u: string) => corta(`REDIRIGE ${u}`), notFound: () => corta("NO EXISTE"), usePathname: () => "/", useRouter: () => ({}) };
});
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { createSession, setupClinic } from "@/lib/accounts";
import type { Role } from "@/lib/core";
import { sql } from "@/lib/db";
import { PERMISOS, puede, type Clave, type Quien } from "@/lib/permisos";

const APP = path.resolve("src/app");
const recorre = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? recorre(path.join(d, e.name)) : [path.join(d, e.name)]));
const archivos = recorre(path.resolve("src")).filter((f) => /\.(ts|tsx|js|jsx)$/.test(f));
/** La ruta como la ve el navegador: sin los grupos «(app)». */
const rutaDe = (f: string) => "/" + path.relative(APP, path.dirname(f)).split(path.sep).filter((p) => p && !p.startsWith("(")).join("/");

type Entrada = { clave: string; archivo: string; tipo: "pagina" | "accion" | "api"; nombre: string };
const entradas: Entrada[] = [];
for (const archivo of archivos) {
  const codigo = readFileSync(archivo, "utf8");
  if (/\/page\.[jt]sx?$/.test(archivo)) entradas.push({ clave: rutaDe(archivo), archivo, tipo: "pagina", nombre: "default" });
  if (/\/route\.[jt]sx?$/.test(archivo)) {
    for (const [, metodo] of codigo.matchAll(/export (?:async )?(?:function|const) (GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\b/g)) {
      entradas.push({ clave: `${metodo} ${rutaDe(archivo)}`, archivo, tipo: "api", nombre: metodo });
    }
  }
  if (/^\s*["']use server["']/.test(codigo)) {
    for (const [, nombre] of codigo.matchAll(/export (?:async )?(?:function|const) (\w+)/g)) entradas.push({ clave: nombre, archivo, tipo: "accion", nombre });
  }
}
const quien = (clave: string) => (PERMISOS as Record<string, Quien>)[clave];
const conSesion = (clave: string) => !["publico", "firma"].includes(quien(clave));

describe("cada página, acción y API declara quién la usa", () => {
  it("la tabla y la aplicación coinciden: ni falta ni sobra", () => {
    const declaradas = Object.keys(PERMISOS).filter((k) => !k.startsWith("ver:"));
    const reales = entradas.map((e) => e.clave);
    expect(reales.filter((c) => !declaradas.includes(c))).toEqual([]);
    expect(declaradas.filter((c) => !reales.includes(c))).toEqual([]);
    expect(new Set(reales).size).toBe(reales.length);
    expect(reales.length).toBeGreaterThan(100);
  });

  it("no hay formas de exportar que la prueba no vea, ni acciones escritas dentro de un componente", () => {
    for (const archivo of archivos) {
      const codigo = readFileSync(archivo, "utf8");
      const accion = /^\s*["']use server["']/.test(codigo);
      if (!accion) expect(codigo, archivo).not.toMatch(/^\s+["']use server["']/m);
      if (accion || /\/route\.[jt]sx?$/.test(archivo)) expect(codigo, archivo).not.toMatch(/export (\{|\*|default)/);
    }
  });

  it("todo lo que pide sesión pasa por el guarda con su propia clave", () => {
    for (const e of entradas.filter((x) => conSesion(x.clave))) {
      const codigo = readFileSync(e.archivo, "utf8");
      const guarda = e.tipo === "api" ? `apiPermiso("${e.clave}")` : null;
      const ok = guarda ? codigo.includes(guarda) : codigo.includes(`requirePermiso("${e.clave}")`) || codigo.includes(`run("${e.clave}",`);
      expect(ok, e.clave).toBe(true);
    }
  });
});

describe("el guarda cierra de verdad, en los cuatro perfiles y en dos consultorios", () => {
  const PERFILES: Role[] = ["odontologo", "admin", "asistencial", "asistente"];
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    process.env.DATA_DIR = "memory";
    delete process.env.DEMO_MODE;
    delete process.env.DATABASE_URL;
    const dueno = await setupClinic("Consultorio Permisos", "", { fullName: "Dra. Dueña", username: "duena", password: "clave-larga-1" });
    const [{ clinic_id }] = await sql<{ clinic_id: string }>("select clinic_id from users where id=$1", [dueno]);
    await sql("insert into clinics (id, name) values ('cli_b','Otro consultorio')");
    for (const [sufijo, clinica] of [["a", clinic_id], ["b", "cli_b"]]) {
      for (const rol of PERFILES) {
        const cuenta = `${rol}_${sufijo}`;
        const id = cuenta === "odontologo_a" ? dueno : cuenta;
        if (id === cuenta) await sql("insert into users (id, clinic_id, username, full_name, password_hash, role) values ($1,$2,$1,$1,'x',$3)", [id, clinica, rol]);
        tokens[cuenta] = await createSession(id);
      }
    }
  });

  const params = { params: Promise.resolve({ id: "x", doc: "x", exam: "x" }), searchParams: Promise.resolve({}) };
  async function llamar(e: Entrada): Promise<string> {
    const modulo = (await import(/* @vite-ignore */ e.archivo)) as Record<string, (...a: unknown[]) => Promise<unknown>>;
    try {
      const r =
        e.tipo === "pagina" ? await modulo.default(params)
        : e.tipo === "api" ? await modulo[e.nombre](new Request("http://x/api?formato=excel&mes=2026-12"), params)
        : await modulo[e.nombre]("x", new FormData(), new FormData(), new FormData());
      return r instanceof Response ? `HTTP ${r.status}` : "PASÓ";
    } catch (error) {
      return (error as Error).message;
    }
  }
  const protegidas = entradas.filter((e) => conSesion(e.clave));
  const conteo = async () => JSON.stringify(await sql("select (select count(*) from audit_log) as a, (select count(*) from expenses) as g, (select count(*) from charges) as c, (select count(*) from doctors) as d, (select count(*) from services) as s, (select count(*) from users) as u"));

  it("sin sesión no entra nadie", async () => {
    sesion.token = "";
    for (const e of protegidas) expect(await llamar(e), e.clave).toMatch(e.tipo === "api" ? /^HTTP 401$/ : /^REDIRIGE \/(ingresar|inicio)$/);
  });

  it.each(["admin_a", "asistencial_a", "asistente_a", "admin_b", "asistencial_b", "asistente_b"])("%s no entra a lo que no es suyo y no cambia nada", async (cuenta) => {
    sesion.token = tokens[cuenta];
    const rol = cuenta.slice(0, -2) as Role;
    const antes = await conteo();
    for (const e of protegidas.filter((x) => !puede({ role: rol }, x.clave as Clave))) {
      expect(await llamar(e), e.clave).toMatch(e.tipo === "api" ? /^HTTP 403$/ : /^REDIRIGE \/pacientes$/);
    }
    expect(await conteo()).toBe(antes);
    // Lo que sí es suyo no lo rechaza el guarda (se miran las lecturas de la API).
    for (const e of protegidas.filter((x) => x.tipo === "api" && x.nombre === "GET" && puede({ role: rol }, x.clave as Clave))) {
      expect(await llamar(e), e.clave).not.toMatch(/^HTTP 40[13]$/);
    }
  });

  it("quién usa qué: Admin igual que el dueño; Asistencial sin nada de dinero ni administración", () => {
    const claves = Object.keys(PERMISOS) as Clave[];
    for (const c of claves) expect(puede({ role: "admin" }, c), c).toBe(puede({ role: "odontologo" }, c));
    const negado: Clave[] = ["/caja", "/caja/cobrar", "/caja/cobros/[id]", "/caja/gastos", "/reportes", "/reportes/cierre", "/papeleo", "/papeleo/relacion", "/pacientes/importar",
      "/ajustes/precios/importar", "leerPreciosAction", "guardarPreciosAction", "GET /api/precios/exportar",
      "createChargeAction", "addPaymentAction", "invoiceAction", "saveRateAction", "voidAction", "addExpenseAction", "addDoctorAction", "updateDoctorAction", "accesoMedicoAction",
      "addAssistantAction", "GET /api/reportes", "GET /api/relacion", "GET /api/pacientes/exportar", "GET /api/gastos/[id]", "ver:totales-caja"];
    for (const c of negado) expect(puede({ role: "asistencial" }, c), c).toBe(false);
    const suyo: Clave[] = ["/", "/manana", "/pacientes", "/pacientes/[id]", "/pacientes/[id]/evolucion", "/pacientes/[id]/odontograma", "/pacientes/[id]/periodontograma",
      "/pacientes/[id]/archivos", "/pacientes/[id]/papel", "/pacientes/[id]/consentimientos", "/remisiones", "visitAction", "cerrarPerioAction", "referralAction", "createAppointmentAction", "GET /api/archivos/[id]"];
    for (const c of suyo) expect(puede({ role: "asistencial" }, c), c).toBe(true);
    for (const c of ["/pacientes/[id]/evolucion", "visitAction", "/reportes", "/caja/gastos", "addDoctorAction"] as Clave[]) expect(puede({ role: "asistente" }, c), c).toBe(false);
    for (const c of ["/caja", "createChargeAction", "createPatientAction"] as Clave[]) expect(puede({ role: "asistente" }, c), c).toBe(true);
  });
});
