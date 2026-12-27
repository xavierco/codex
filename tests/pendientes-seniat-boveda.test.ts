/** Listas accionables, Carpeta SENIAT, adaptador fiscal y bóveda documental (migración 042). */
import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import { changeStatus, createAppointment } from "@/lib/appointments";
import { cerrarCaja } from "@/lib/arqueo";
import { createCharge, voidRecord } from "@/lib/billing";
import { addItem, addStage, createBudget, updateStage } from "@/lib/budgets";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { fileResponse } from "@/lib/file-response";
import { addClinicDocument, deleteClinicDocument, expiryState, listClinicDocuments, readClinicDocument } from "@/lib/paperwork";
import { createPatient } from "@/lib/patients";
import { citasRecuperables, etapasSinCita, pagosPorVerificar, totalPendientes, verificadosRecientes, verificarPago } from "@/lib/pendientes";
import { puede } from "@/lib/permisos";
import { adaptadorFiscal, carpetaMensual, celda, guardarAdaptadorFiscal, paqueteMensual } from "@/lib/seniat";
import { addDays, dateKey } from "@/lib/time";

let dentist: User;
let assistant: User;
let other: User;
let ana = "";
let luis = "";
const today = dateKey();
const month = today.slice(0, 7);
const rate = "100";

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  const clave = "clave-de-prueba-1";
  await setupClinic("Consultorio Listas", "", { fullName: "Dra Prueba", username: "dra", password: clave });
  dentist = (await userBySession(await login("dra", clave)))!;
  assistant = { ...dentist, role: "asistente" };
  await sql("insert into clinics (id, name) values ('cli_b','Otro')");
  await sql("insert into users (id, clinic_id, username, full_name, password_hash, role) values ('u_b','cli_b','otro','Otro','x','odontologo')");
  other = { id: "u_b", clinicId: "cli_b", fullName: "Otro", role: "odontologo", clinicName: "Otro" };
  ana = await createPatient(dentist, { full_name: "Ana Inventada", phone: "0414-1112233" });
  luis = await createPatient(dentist, { full_name: "=Luis Inventado" });
}, 60_000);
afterAll(closeDb);

const slot = (days: number, time: string) => ({ date: addDays(today, days), time, minutes: 30, reason: "Control" });

it("la migración 042 se puede repetir", async () => {
  const migration = readFileSync("migrations/042_listas_accionables_carpeta_seniat.sql", "utf8");
  for (const statement of migration.replace(/--.*$/gm, "").split(";").map((s) => s.trim()).filter(Boolean)) await sql(statement);
});

describe("citas recuperables y etapas sin cita", () => {
  it("salen mientras no haya otra cita futura, una por paciente y solo de su consultorio", async () => {
    const cita = await createAppointment(dentist, { patientId: ana }, slot(3, "09:00"));
    expect(await citasRecuperables(dentist)).toEqual([]);
    await changeStatus(dentist, cita, "Cancelada");
    const [fila, ...resto] = await citasRecuperables(dentist);
    expect([fila.id, fila.status, resto.length]).toEqual([cita, "Cancelada", 0]);
    expect(await citasRecuperables(other)).toEqual([]);
    await createAppointment(dentist, { patientId: ana }, slot(5, "09:00"));
    expect(await citasRecuperables(dentist)).toEqual([]);
  });

  it("solo etapas aceptadas o en curso sin cita futura", async () => {
    const plan = await createBudget(dentist, luis, "Plan");
    const una = await addStage(dentist, plan, "Uno");
    await addStage(dentist, plan, "Dos");
    await addItem(dentist, plan, { name: "Corona", usd: "100", stageId: una });
    expect(await etapasSinCita(dentist)).toEqual([]);
    await updateStage(dentist, plan, una, { status: "aceptada" });
    expect((await etapasSinCita(assistant)).map((e) => e.stage_name)).toEqual(["Uno"]);
    expect(await etapasSinCita(other)).toEqual([]);
    await expect(etapasSinCita({ ...dentist, role: "asistencial" })).rejects.toThrow();
    await createAppointment(dentist, { patientId: luis }, slot(2, "10:00"));
    expect(await etapasSinCita(dentist)).toEqual([]);
  });
});

describe("pagos por verificar y Carpeta SENIAT", () => {
  let zelle = "";
  it("el efectivo y lo anulado no entran; verificar guarda quién y cuándo una sola vez", async () => {
    const pagar = (method: string, amount: string) => createCharge(dentist, { patientId: luis, rate, items: [{ name: "Consulta", usd: "50" }], payment: { method, amount, rate, reference: "999" } });
    await pagar("zelle", "20");
    await pagar("efectivo_usd", "10");
    await pagar("pago_movil", "1000");
    await pagar("transferencia", "500");
    const [{ id: anulado }] = await sql<{ id: string }>("select id from payments where method='transferencia'");
    await voidRecord(dentist, "payment", anulado, "repetido");

    const pendientes = await pagosPorVerificar(dentist);
    expect(pendientes.map((p) => p.method).sort()).toEqual(["pago_movil", "zelle"]);
    zelle = pendientes.find((p) => p.method === "zelle")!.id;
    await expect(pagosPorVerificar(assistant)).rejects.toThrow();
    expect(() => verificarPago(assistant, zelle)).toThrow();
    await expect(verificarPago(other, zelle)).rejects.toThrow("no encontrado");
    await expect(verificarPago(dentist, anulado)).rejects.toThrow("anulado");
    await verificarPago(dentist, zelle);
    await verificarPago(dentist, zelle);
    expect((await verificadosRecientes(dentist)).map((v) => [v.id, v.by])).toEqual([[zelle, "Dra Prueba"]]);
    expect(await pagosPorVerificar(dentist)).toHaveLength(1);
    await expect(sql("delete from payment_verifications")).rejects.toThrow();
    expect(await totalPendientes(dentist)).toBe(1);
    expect(await totalPendientes(assistant)).toBe(0);
  });

  it("resume el mes en USD y Bs, con arqueos, y exporta un paquete sin fórmulas", async () => {
    await cerrarCaja(dentist, { day: today, counted: { efectivo_usd: "10", zelle: "20", pago_movil: "1000" } });
    const c = await carpetaMensual(dentist, month);
    expect([c.total.usd, c.total.bs, c.verificados, c.porVerificar, c.arqueos.length]).toEqual([4000, 400000, 1, 1, 1]);
    expect(c.medios.map((m) => m.method)).toEqual(["efectivo_usd", "zelle", "pago_movil"]);
    expect((await carpetaMensual(other, month)).movimientos).toEqual([]);
    await expect(carpetaMensual(assistant, month)).rejects.toThrow();
    await expect(carpetaMensual(dentist, "2026-13")).rejects.toThrow("mes");
    await expect(carpetaMensual(dentist, month, "sede-ajena")).rejects.toThrow("Sede");

    const files = unzip(await paqueteMensual(dentist, month));
    expect(Object.keys(files).sort()).toEqual(["LEEME.txt", `arqueos-${month}.csv`, `ingresos-${month}.csv`, `resumen-${month}.csv`, `ventas-y-compras-${month}.xlsx`]);
    const ingresos = files[`ingresos-${month}.csv`];
    expect(ingresos.split("\r\n").filter(Boolean)).toHaveLength(4);
    expect(ingresos).toContain(`"'=Luis Inventado"`);
    expect(ingresos).not.toContain("Consulta");
    expect(files[`resumen-${month}.csv`]).toContain(`"TOTAL";"";"3";"";"40,00";"4000,00"`);
    expect(celda('a"b')).toBe('"a""b"');
  });
});

/** Lee el ZIP propio por sus cabeceras locales. */
function unzip(data: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; data.readUInt32LE(i) === 0x04034b50; ) {
    const size = data.readUInt32LE(i + 18);
    const length = data.readUInt16LE(i + 26);
    const start = i + 30 + length;
    out[data.toString("utf8", i + 30, i + 30 + length)] = inflateRawSync(data.subarray(start, start + size)).toString("utf8");
    i = start + size;
  }
  return out;
}

describe("adaptador fiscal y bóveda", () => {
  it("arranca desactivado, exige proveedor y queda por consultorio", async () => {
    expect((await adaptadorFiscal(dentist)).mode).toBe("interno");
    expect(() => guardarAdaptadorFiscal(dentist, { mode: "imprenta_digital", providerName: "", providerRif: "", authorization: "" })).toThrow("proveedor");
    await guardarAdaptadorFiscal(dentist, { mode: "imprenta_digital", providerName: "Imprenta Prueba", providerRif: "j-1", authorization: "" });
    expect((await adaptadorFiscal(dentist)).provider_rif).toBe("J-1");
    expect((await adaptadorFiscal(other)).mode).toBe("interno");
    await expect(adaptadorFiscal(assistant)).rejects.toThrow();
  });

  it("valida el tipo, aísla por consultorio y borra el contenido", async () => {
    const pdf = new TextEncoder().encode("%PDF-1.4 prueba");
    const id = await addClinicDocument(dentist, { title: "RIF", expires: addDays(today, 10), category: "rif", fileName: "rif.pdf", file: pdf });
    const csv = await addClinicDocument(dentist, { title: "Libro", expires: "", category: "soporte_contable", fileName: "libro.csv", file: new TextEncoder().encode("a;b\n1;2\n") });
    const base = { title: "Malo", expires: "" };
    expect(() => addClinicDocument(dentist, { ...base, fileName: "x.csv", file: new Uint8Array([0, 1, 2]) })).toThrow("Solo se aceptan");
    expect(() => addClinicDocument(dentist, { ...base, fileName: "x.exe", file: new TextEncoder().encode("hola") })).toThrow("Solo se aceptan");
    expect(() => addClinicDocument(dentist, { ...base, file: new Uint8Array(8 * 1024 * 1024 + 1) })).toThrow("8 MB");
    expect(() => addClinicDocument(dentist, { ...base, category: "otra" })).toThrow("categoría");
    expect(() => addClinicDocument(assistant, base)).toThrow();

    expect((await listClinicDocuments(dentist)).map((d) => d.category).sort()).toEqual(["rif", "soporte_contable"]);
    expect(await listClinicDocuments(other)).toEqual([]);
    expect(await readClinicDocument(other, id)).toBeNull();
    await expect(deleteClinicDocument(other, id)).rejects.toThrow("no encontrado");
    await expect(readClinicDocument(assistant, id)).rejects.toThrow();
    expect(fileResponse((await readClinicDocument(dentist, csv))!, "Libro").headers.get("content-disposition")).toMatch(/^attachment; .*\.csv$/);

    await deleteClinicDocument(dentist, id);
    expect(await readClinicDocument(dentist, id)).toBeNull();
    const [row] = await sql<{ vacio: boolean; deleted_by: string }>("select content is null as vacio, deleted_by from clinic_documents where id=$1", [id]);
    expect(row).toEqual({ vacio: true, deleted_by: dentist.id });
  });

  it("marca vencido y próximo a vencer", () => {
    expect([expiryState(addDays(today, -1)), expiryState(addDays(today, 30)), expiryState(addDays(today, 200)), expiryState(null)]).toEqual(["vencido", "por_vencer", "vigente", null]);
  });

  it("permisos por rol", () => {
    for (const clave of ["/papeleo/seniat", "/papeleo/boveda", "/papeleo/fiscal", "ver:pagos-por-verificar", "verificarPagoAction", "deleteDocumentAction", "GET /api/seniat/paquete"] as const) {
      expect(puede({ role: "odontologo" }, clave) && puede({ role: "admin" }, clave), clave).toBe(true);
      expect(puede({ role: "asistente" }, clave) || puede({ role: "asistencial" }, clave), clave).toBe(false);
    }
    expect(puede({ role: "asistente" }, "/pendientes")).toBe(true);
  });
});
