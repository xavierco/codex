import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { addAssistant, login, setupClinic, userBySession } from "@/lib/accounts";
import { deriveKey, newSalt, restoreBackup, writeBackup } from "@/lib/backup-format";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { addToothRecord, toothRecords } from "@/lib/history";
import { createPatient } from "@/lib/patients";
import { aplicar, cal, cambioMalo, Datos, describir, examen, margenVisto, PREFS, recorrido, resumen, tendencia } from "@/lib/perio";
import { abrirRevision, anotar, cerrar, descartar, guardar, guardarPreferencias, notas, preferencias, revisiones } from "@/lib/perio-db";
import { bloque } from "@/lib/perio-dibujo";

vi.mock("server-only", () => ({}));

const clave = "clave-de-prueba-1";
let dentista: User, asistente: User, ajeno: User;
let n = 0;
const paciente = async () => (await createPatient(dentista, { full_name: `Paciente Perio ${++n}`, id_type: "V", id_number: `90000${n}` } as never)) as string;
const unica = async (p: string) => (await revisiones(dentista, p))[0];

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  await setupClinic("Consultorio Perio", "", { fullName: "Dra Perio", username: "perio", password: clave });
  dentista = (await userBySession(await login("perio", clave)))!;
  await addAssistant(dentista, { fullName: "Asis Perio", username: "asisperio", password: clave });
  await sql("update users set must_change=false where username='asisperio'"); // ya cambió la inicial
  asistente = (await userBySession(await login("asisperio", clave)))!;
  await sql("insert into clinics (id, name) values ('cli_ajena','Ajeno')");
  await sql("insert into users (id, clinic_id, username, full_name, password_hash, role) values ('usr_ajeno','cli_ajena','ajeno','Dr Ajeno','x','odontologo')");
  ajeno = { ...dentista, id: "usr_ajeno", clinicId: "cli_ajena" };
}, 60_000);

afterAll(async () => {
  await closeDb();
});

describe("cálculos", () => {
  it("un margen sin anotar no es 0: la inserción queda marcada como estimada", () => {
    const x = examen({ "16.v.0.pd": 5, "16.v.1.pd": 5, "16.v.1.gm": 0, "16.v.2.pd": 3, "16.v.2.gm": -1 });
    expect(x[16].v.map((s) => s.gm)).toEqual([null, 0, -1]);
    expect(x[16].v.map((s) => cal(x[16], s))).toEqual([{ v: 5, estimado: true }, { v: 5, estimado: false }, { v: 2, estimado: false }]);
    expect(resumen(x)).toMatchObject({ sites: 3, mid: 2, calN: 3, estimados: 1, cal: 4 });
  });

  it("una estimada no fabrica un cambio de inserción entre revisiones", () => {
    const antes = examen({ "11.v.0.pd": 3 }), ahora = examen({ "11.v.0.pd": 3, "11.v.0.gm": 3 });
    expect(tendencia(antes[11], antes[11].v[0], ahora[11], ahora[11].v[0])).toBe(0);
    const medido = examen({ "11.v.0.pd": 3, "11.v.0.gm": 0 });
    expect(tendencia(medido[11], medido[11].v[0], ahora[11], ahora[11].v[0])).toBe(1);
  });

  it("el signo es solo presentación: el mismo dato se ve al revés y no cambia", () => {
    const datos: Datos = { "23.v.0.pd": 2, "23.v.0.gm": 3 };
    expect([margenVisto(3, PREFS), margenVisto(3, { ...PREFS, signo: "negativo" }), margenVisto(-1, PREFS), margenVisto(-1, { ...PREFS, signo: "negativo" }), margenVisto(0, PREFS)]).toEqual(["+3", "−3", "−1", "+1", "0"]);
    const x = examen(datos);
    expect(bloque([23], "a", { x, prefs: PREFS })).toContain(">3</text>");
    expect(bloque([23], "a", { x, prefs: { ...PREFS, signo: "negativo" } })).toContain(">−3</text>");
    expect(x[23].v[0].gm).toBe(3);
  });

  it("recorridos: 192 sitios sin repetir en los dos órdenes", () => {
    for (const orden of ["arcada", "diente"] as const) {
      const r = recorrido(orden);
      expect(new Set(r.map((c) => `${c.t}.${c.f}.${c.i}`)).size).toBe(192);
      expect(r).toHaveLength(192);
    }
    expect(recorrido("diente").slice(0, 6).map((c) => `${c.t}${c.f}${c.i}`)).toEqual(["18v2", "18v1", "18v0", "18l2", "18l1", "18l0"]);
  });

  it.each([
    ["16.v.0.pd", 0], ["16.v.0.pd", 19], ["16.v.0.gm", -19], ["16.v.0.b", true], ["16.v.0.pd", null], ["36.implant", true], ["16.furc.m", 3], ["41.mob", 1],
  ])("acepta %s = %s", (k, v) => expect(cambioMalo([k, v])).toBeNull());

  it.each([
    ["16.v.0.pd", 20], ["16.v.0.pd", -1], ["16.v.0.pd", 2.5], ["16.v.0.pd", "3"], ["16.v.0.gm", 20], ["16.v.0.b", 1], ["16.v.3.pd", 1], ["19.v.0.pd", 1], ["55.v.0.pd", 1],
    ["016.v.0.pd", 1], ["16.x.0.pd", 1], ["11.furc.v", 1], ["36.furc.m", 1], ["16.mob", 4], ["__proto__", 1], ["16.nota", "<b>"], ["16.v.0.pd.x", 1],
  ])("rechaza %s = %s", (k, v) => expect(cambioMalo([k, v])).not.toBeNull());

  it("false y movilidad 0 equivalen a no anotar; margen 0 sí se guarda", () => {
    expect(aplicar({ "16.v.0.b": true, "41.mob": 2 }, [["16.v.0.b", false], ["41.mob", 0], ["16.v.0.gm", 0], ["16.v.0.pd", 0]])).toEqual({ "16.v.0.gm": 0, "16.v.0.pd": 0 });
    expect(describir(["16.v.2.gm", -2])).toBe("16 vestibular distal, margen (+ recesión): -2");
  });
});

describe("borrador, cierre y permisos", () => {
  it("precarga ausentes e implantes del odontograma sin tocarlo, y reutiliza el borrador", async () => {
    const p = await paciente();
    await addToothRecord(dentista, p, 18, null, "ausente");
    await addToothRecord(dentista, p, 36, null, "implante");
    await addToothRecord(dentista, p, 46, null, "extraccion");
    await addToothRecord(dentista, p, 55, null, "ausente"); // temporal: no entra
    const antes = await toothRecords(dentista, p);
    const id = await abrirRevision(dentista, p);
    expect(await abrirRevision(dentista, p)).toBe(id);
    expect((await unica(p)).datos).toEqual({ "18.missing": true, "36.implant": true });
    await guardar(dentista, p, id, [["18.missing", false], ["46.implant", true]]);
    expect(await toothRecords(dentista, p)).toEqual(antes);
  });

  it("dos pestañas se suman, un reintento no duplica y sin cambios no sube la versión", async () => {
    const p = await paciente();
    const id = await abrirRevision(dentista, p);
    const a = await guardar(dentista, p, id, [["11.v.0.pd", 3]]);
    const b = await guardar(dentista, p, id, [["21.v.0.pd", 4]]); // otra pestaña que no sabía de la primera
    expect(b).toEqual({ datos: { "11.v.0.pd": 3, "21.v.0.pd": 4 }, version: a.version + 1, cerrada: false });
    expect(await guardar(dentista, p, id, [["21.v.0.pd", 4]])).toMatchObject({ version: b.version });
    expect(await guardar(dentista, p, id, [])).toMatchObject({ version: b.version, datos: b.datos });
  });

  it("un cambio no válido rechaza el lote entero", async () => {
    const p = await paciente();
    const id = await abrirRevision(dentista, p);
    expect(() => guardar(dentista, p, id, [["11.v.0.pd", 3], ["11.v.0.gm", 99]])).toThrow("no válido");
    expect(() => guardar(dentista, p, id, "todo")).toThrow();
    expect((await unica(p)).datos).toEqual({});
  });

  it("al cerrar queda congelada, firmada y auditada; solo admite notas", async () => {
    const p = await paciente();
    const id = await abrirRevision(dentista, p);
    await expect(cerrar(dentista, p, id, 0)).rejects.toThrow("al menos un sondaje");
    await expect(anotar(dentista, p, id, "x")).rejects.toThrow("abierta");
    const { version } = await guardar(dentista, p, id, [["11.v.0.pd", 3]]);
    await expect(cerrar(dentista, p, id, version - 1)).rejects.toThrow("cambió");
    await cerrar(dentista, p, id, version);
    expect(await guardar(dentista, p, id, [["11.v.0.pd", 9]])).toMatchObject({ cerrada: true, datos: { "11.v.0.pd": 3 } });
    await expect(cerrar(dentista, p, id, version)).rejects.toThrow("ya está cerrada");
    await expect(descartar(dentista, p, id)).rejects.toThrow("no se borra");
    await anotar(dentista, p, id, " El 11 vestibular mesial era 4 ");
    expect(await notas(dentista, id)).toMatchObject([{ body: "El 11 vestibular mesial era 4", autor: "Dra Perio" }]);
    expect(await unica(p)).toMatchObject({ firmante: "Dra Perio", intacta: true, datos: { "11.v.0.pd": 3 } });
    const rastro = await sql<{ action: string }>("select action from audit_log where entity='perio' and entity_id=$1 order by seq", [id]);
    expect(rastro.map((r) => r.action)).toEqual(["periodontograma_abierto", "periodontograma_cerrado", "adenda_creada"]);
    // La base tampoco deja; y si alguien quita ese freno y la toca, la huella lo delata.
    await expect(sql("update perio_exams set data='{}' where id=$1", [id])).rejects.toThrow("no se modifica");
    await expect(sql("delete from perio_exams where id=$1", [id])).rejects.toThrow("no se modifica");
    await expect(sql("delete from perio_addenda where exam_id=$1", [id])).rejects.toThrow("no se modifica");
    await sql("alter table perio_exams disable trigger perio_frozen");
    await sql("update perio_exams set data='{\"11.v.0.pd\":2}' where id=$1", [id]);
    await sql("alter table perio_exams enable trigger perio_frozen");
    expect((await unica(p)).intacta).toBe(false);
    // Cerrada la anterior, se puede abrir otra.
    expect(await abrirRevision(dentista, p)).not.toBe(id);
    expect((await revisiones(dentista, p)).map((r) => !!r.cerrada)).toEqual([false, true]);
  });

  it("descartar borra solo el borrador y queda el rastro", async () => {
    const p = await paciente();
    const id = await abrirRevision(dentista, p);
    await descartar(dentista, p, id);
    expect(await revisiones(dentista, p)).toEqual([]);
    expect(await sql("select 1 from audit_log where action='periodontograma_descartado' and entity_id=$1", [id])).toHaveLength(1);
  });

  it("la asistente no puede hacer nada de esto", async () => {
    const p = await paciente();
    const id = await abrirRevision(dentista, p);
    const solo = "Solo el odontólogo";
    await expect(revisiones(asistente, p)).rejects.toThrow(solo);
    await expect(notas(asistente, id)).rejects.toThrow(solo);
    for (const f of [() => abrirRevision(asistente, p), () => guardar(asistente, p, id, []), () => cerrar(asistente, p, id, 0), () => descartar(asistente, p, id), () => anotar(asistente, p, id, "x"), () => guardarPreferencias(asistente, {})]) {
      expect(f).toThrow(solo);
    }
  });

  it("otro consultorio, u otro paciente, no ve ni toca la revisión", async () => {
    const p = await paciente(), q = await paciente();
    const id = await abrirRevision(dentista, p);
    expect(await revisiones(ajeno, p)).toEqual([]);
    expect(await notas(ajeno, id)).toEqual([]);
    await expect(abrirRevision(ajeno, p)).rejects.toThrow("Paciente no encontrado");
    for (const [u, pac] of [[ajeno, p], [dentista, q]] as const) {
      await expect(guardar(u, pac, id, [["11.v.0.pd", 3]])).rejects.toThrow("no encontrada");
      await expect(cerrar(u, pac, id, 0)).rejects.toThrow("no encontrada");
      await expect(descartar(u, pac, id)).rejects.toThrow("no encontrada");
      await expect(anotar(u, pac, id, "x")).rejects.toThrow("no encontrada");
    }
    expect((await unica(p)).datos).toEqual({});
  });

  it("las preferencias son del consultorio, con valores conocidos, y no cambian los datos", async () => {
    const p = await paciente();
    const id = await abrirRevision(dentista, p);
    await guardar(dentista, p, id, [["11.v.0.gm", 2]]);
    expect(await preferencias(dentista)).toEqual(PREFS);
    await guardarPreferencias(dentista, { signo: "negativo", orden: "diente", sangrado: "<script>" });
    expect(await preferencias(dentista)).toEqual({ signo: "negativo", orden: "diente", sangrado: "antes" });
    expect(await preferencias(ajeno)).toEqual(PREFS);
    expect((await unica(p)).datos).toEqual({ "11.v.0.gm": 2 });
  });
});

describe("respaldo", () => {
  it("un respaldo de antes del periodontograma se restaura y el consultorio queda con las preferencias de fábrica", async () => {
    const carpeta = await mkdtemp(path.join(tmpdir(), "perio-"));
    const archivo = path.join(carpeta, "viejo.odb");
    const sal = newSalt(), llave = await deriveKey("respaldo-de-prueba", sal);
    const { PGlite } = await import("@electric-sql/pglite");
    const { runMigrations, migrationNames } = await import("@/lib/migrate");
    const todas = migrationNames(path.resolve("migrations"));
    // Una base hasta la 019, como la de antes.
    const vieja = await PGlite.create();
    const antes = path.join(carpeta, "migraciones");
    const { cp, mkdir } = await import("node:fs/promises");
    await mkdir(antes);
    for (const m of todas.filter((x) => x < "020")) await cp(path.resolve("migrations", m), path.join(antes, m));
    const consulta = (db: InstanceType<typeof PGlite>) => async <T>(t: string, v: unknown[] = []) => (await db.query<T>(t, v)).rows;
    await runMigrations(async (s) => void (await vieja.exec(s)), consulta(vieja), antes);
    await vieja.exec("insert into clinics (id, name) values ('cli_v','Viejo')");
    // El respaldo de entonces no nombraba las tablas nuevas.
    const { TABLES } = await import("@/lib/backup-format");
    const guardadas = TABLES.splice(0, TABLES.length);
    TABLES.push(...guardadas.filter((t) => !t.name.startsWith("perio_") && t.name !== "doctors" && t.name !== "name_history" && t.name !== "paper_voids" && t.name !== "referrals" && t.name !== "clinic_branches" && !t.name.startsWith("budget") && t.name !== "cash_closings" && t.name !== "payment_verifications" && t.name !== "fiscal_adapter_config"));
    try {
      await writeBackup(consulta(vieja), archivo, llave, sal);
    } finally {
      TABLES.splice(0, TABLES.length, ...guardadas);
    }
    const nueva = await PGlite.create();
    await runMigrations(async (s) => void (await nueva.exec(s)), consulta(nueva), path.resolve("migrations"));
    await nueva.transaction(async (tx) => restoreBackup(async <T>(t: string, v: unknown[] = []) => (await tx.query<T>(t, v)).rows, archivo, llave, todas));
    expect(await consulta(nueva)("select name, perio_prefs from clinics")).toEqual([{ name: "Viejo", perio_prefs: "{}" }]);
    await vieja.close();
    await nueva.close();
    await rm(carpeta, { recursive: true, force: true });
  }, 60_000);
});
