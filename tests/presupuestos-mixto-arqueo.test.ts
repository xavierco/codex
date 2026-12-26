/** Presupuestos por etapas, pago mixto con idempotencia y arqueo de caja (migración 040). */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import { arqueoDelDia, cerrarCaja, cierres } from "@/lib/arqueo";
import { estadoCierre } from "@/lib/arqueo-calculo";
import { addPayment, createCharge, getCharge, paymentsWhere, voidRecord } from "@/lib/billing";
import { createBranch, removeBranch } from "@/lib/branches";
import { resumen } from "@/lib/budget-totals";
import { addItem, addStage, archiveBudget, assignItem, createBudget, getBudget, listBudgets, moveStage, updateStage } from "@/lib/budgets";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { bsFromUsd } from "@/lib/money";
import { createPatient } from "@/lib/patients";
import { dateKey } from "@/lib/time";

let dentist: User;
let assistant: User;
let patientId = "";
const today = dateKey();

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  const clave = "clave-de-prueba-1";
  await setupClinic("Consultorio Etapas", "", { fullName: "Dra Prueba", username: "dra", password: clave });
  dentist = (await userBySession(await login("dra", clave)))!;
  assistant = { ...dentist, role: "asistente" };
  patientId = await createPatient(dentist, { full_name: "Paciente Inventado" });
}, 60_000);
afterAll(closeDb);

const count = async (table: string) => (await sql<{ n: number }>(`select count(*)::int as n from ${table}`))[0].n;

it("la migración 040 se puede repetir sin romper nada", async () => {
  const migration = readFileSync("migrations/040_presupuestos_etapas_pago_mixto_arqueo.sql", "utf8");
  for (const statement of migration.replace(/--.*$/gm, "").split(";").map((s) => s.trim()).filter(Boolean)) await sql(statement);
});

describe("presupuestos por etapas", () => {
  it("sin etapas se suma todo; con etapas hay subtotales, orden, estados y avance", async () => {
    const id = await createBudget(assistant, patientId, "");
    const item = await addItem(dentist, id, { name: "Consulta", usd: "30" });
    let r = resumen((await getBudget(dentist, id))!);
    expect([r.total, r.activas, r.sinEtapa.length]).toEqual([3000, 0, 1]);

    const one = await addStage(dentist, id, "");
    const two = await addStage(dentist, id, "Rehabilitación");
    await assignItem(dentist, id, item, one);
    await addItem(dentist, id, { name: "Corona", usd: "200", stageId: two });
    await updateStage(dentist, id, one, { status: "completada" });
    r = resumen((await getBudget(dentist, id))!);
    expect(r.etapas.map((e) => [e.name, e.subtotal])).toEqual([["Etapa 1", 3000], ["Rehabilitación", 20000]]);
    expect([r.total, r.completadas, r.activas]).toEqual([23000, 1, 2]);

    await moveStage(dentist, id, two, -1);
    expect((await getBudget(dentist, id))!.stages.map((s) => s.id)).toEqual([two, one]);
    await updateStage(dentist, id, two, { status: "cancelada" });
    r = resumen((await getBudget(dentist, id))!);
    expect([r.total, r.completadas, r.activas]).toEqual([3000, 1, 1]);
    expect(() => updateStage(dentist, id, one, { status: "otra" })).toThrow("Estado");

    const other = await createBudget(dentist, patientId, "Otro");
    await expect(assignItem(dentist, other, item, one)).rejects.toThrow("Etapa no encontrada");
    await expect(getBudget({ ...dentist, clinicId: "ajeno" }, id)).resolves.toBeNull();
    await archiveBudget(dentist, other);
    expect((await listBudgets(dentist, patientId)).map((b) => b.id)).toEqual([id]);
    await expect(addItem(dentist, other, { name: "X", usd: "1" })).rejects.toThrow("no encontrado");
  });
});

const rate = "100";
const nuevoCobro = (usd: string) => createCharge(dentist, { patientId, rate, items: [{ name: "Tratamiento", usd }] });
const mixto = (total: string, bs = "4000") => ({
  method: "", amount: "", rate, total,
  tramos: [
    { method: "efectivo_usd", amount: "30" },
    { method: "pago_movil", amount: bs, reference: "1234" },
    { method: "zelle", amount: "30" },
  ],
});

describe("pago mixto", () => {
  it("guarda cada tramo con su moneda, tasa y equivalente, una sola vez por clave", async () => {
    const id = await nuevoCobro("100");
    const before = await count("payments");
    const [a, b] = await Promise.all([addPayment(dentist, id, mixto("100"), "clave-mixto-1"), addPayment(dentist, id, mixto("100"), "clave-mixto-1")]);
    expect(b).toBe(a);
    expect(await count("payments")).toBe(before + 3);
    const lines = await paymentsWhere(dentist, "y.charge_id = $2", [id]);
    expect(new Set(lines.map((l) => l.group_id)).size).toBe(1);
    expect(lines.find((l) => l.method === "pago_movil")).toMatchObject({ currency: "VES", amount_cents: 400000, usd_cents: 4000, reference: "1234" });
    expect((await getCharge(dentist, id))!.paid_usd_cents).toBe(10000);
  });
  it("rechaza sumas que no cuadran o pasan el saldo, sin guardar ningún tramo ni gastar la clave", async () => {
    const id = await nuevoCobro("100");
    const before = await count("payments");
    await expect(addPayment(dentist, id, mixto("90"), "clave-mixto-2")).rejects.toThrow("suman");
    await expect(addPayment(dentist, id, mixto(""))).rejects.toThrow("total");
    await expect(addPayment(dentist, id, mixto("160", "10000"))).rejects.toThrow("supera el saldo");
    expect(await count("payments")).toBe(before);
    await addPayment(dentist, id, mixto("100"), "clave-mixto-2");
    expect(await count("payments")).toBe(before + 3);
  });
  it("tolera el redondeo de la tasa y también entra al crear el cobro; el pago simple queda sin grupo", async () => {
    const real = "948.46380000";
    const bs = (bsFromUsd(7000, real) / 100).toFixed(2).replace(".", ",");
    const id = await createCharge(dentist, {
      patientId, rate: real, items: [{ name: "Resina", usd: "100" }],
      payment: { method: "", amount: "", rate: real, total: "100", tramos: [{ method: "efectivo_usd", amount: "30" }, { method: "punto", amount: bs }] },
    });
    expect((await getCharge(dentist, id))!.paid_usd_cents).toBe(10000);
    const simple = await createCharge(dentist, { patientId, rate, items: [{ name: "Consulta", usd: "10" }], payment: { method: "zelle", amount: "10", rate } });
    expect((await paymentsWhere(dentist, "y.charge_id = $2", [simple]))[0].group_id).toBeNull();
  });
});

describe("arqueo de caja", () => {
  beforeAll(async () => {
    for (const p of await paymentsWhere(dentist, "true", [])) await voidRecord(dentist, "payment", p.id, "limpiar prueba");
  });

  it("agrupa cada tramo por medio y moneda, sin los anulados", async () => {
    const id = await nuevoCobro("200");
    await addPayment(dentist, id, mixto("100"));
    const extra = await addPayment(dentist, id, { method: "efectivo_usd", amount: "5", rate });
    await voidRecord(dentist, "payment", extra, "era de otro día");
    const a = await arqueoDelDia(dentist, today);
    expect(a.medios.map((m) => [m.method, m.amount])).toEqual([["efectivo_usd", 3000], ["zelle", 3000], ["pago_movil", 400000]]);
    expect(a.total).toEqual({ enUsd: 6000, enBs: 400000, equivUsd: 10000, equivBs: 1000000 });
  });

  it("guarda esperado contra contado, con historial y sin duplicar por reintento", async () => {
    const counted = { efectivo_usd: "25", zelle: "30", pago_movil: "4.100,00" };
    await expect(cerrarCaja(dentist, { day: today, counted: { zelle: "30" } })).rejects.toThrow("Falta lo contado");
    const id = await cerrarCaja(dentist, { day: today, counted, notes: "vuelto" }, "clave-cierre-1");
    expect(await cerrarCaja(dentist, { day: today, counted }, "clave-cierre-1")).toBe(id);
    const [saved] = await cierres(dentist);
    expect(saved.lines.map((l) => l.counted - l.expected)).toEqual([-500, 0, 10000]);
    expect(estadoCierre(saved.lines)).toBe("con diferencias");
    await cerrarCaja(dentist, { day: today, counted: { efectivo_usd: "30", zelle: "30", pago_movil: "4000" } });
    expect((await cierres(dentist)).map((c) => estadoCierre(c.lines)).sort()).toEqual(["con diferencias", "cuadrado"]);
    await expect(sql("delete from cash_closings")).rejects.toThrow();
    await expect(arqueoDelDia(assistant, today)).rejects.toThrow();
    expect(() => cerrarCaja(assistant, { counted })).toThrow();
  });

  it("filtra por sede, y una sede con cobros se desactiva en vez de borrarse", async () => {
    const centro = await createBranch(dentist, { name: "Centro" });
    const este = await createBranch(dentist, { name: "Este" });
    const id = await nuevoCobro("50");
    await addPayment(dentist, id, { method: "efectivo_bs", amount: "1000", rate, branchId: este.id });
    expect((await arqueoDelDia(dentist, today, este.id)).total.enBs).toBe(100000);
    expect((await arqueoDelDia(dentist, today, centro.id)).medios).toEqual([]);
    await cerrarCaja(dentist, { day: today, branchId: este.id, counted: { efectivo_bs: "1000" } });
    expect((await cierres(dentist, este.id))[0].branch_name).toBe("Este");
    expect(await removeBranch(dentist, este.id)).toBe("desactivada");
    await expect(arqueoDelDia(dentist, today, "no-existe")).rejects.toThrow("Sede");
  });
});
