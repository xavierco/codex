/** Reportes: los totales coinciden con Caja y con la Relación del mes; anulados, notas de crédito, tasas y consultorios. */
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const sesion = vi.hoisted(() => ({ token: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "odonto_sesion" ? { value: sesion.token } : undefined), set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRIGE ${u}`); }, usePathname: () => "/", useRouter: () => ({}) }));

import CashPage from "@/app/(app)/caja/page";
import CierrePage from "@/app/(app)/reportes/cierre/page";
import ReportsPage from "@/app/(app)/reportes/page";
import { GET } from "@/app/api/reportes/route";
import { createSession, setupClinic, userBySession } from "@/lib/accounts";
import { addPayment, balanceOf, chargesWhere, createCharge, voidRecord } from "@/lib/billing";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { addExpense } from "@/lib/expenses";
import { parseXlsx } from "@/lib/patient-io";
import { createPatient } from "@/lib/patients";
import { saveRate } from "@/lib/rates";
import { borrarAntiguos } from "@/lib/support/chat";
import { barras, deudores, hojas, movimientos, porMetodo, porTratamiento, rango, totales } from "@/lib/reportes";
import { monthReport } from "@/lib/report";
import { addDays, dateKey } from "@/lib/time";

const HOY = dateKey();
const MES = HOY.slice(0, 7);
const PASADO = addDays(`${MES}-01`, -1).slice(0, 7);
let dueno: User, ajeno: User;
let anuladoViejo = "";

const gasto = (user: User, amount: string, currency: "USD" | "VES", extra: { date?: string; docType?: string; category?: string } = {}) =>
  addExpense(user, {
    supplierName: "Proveedor", supplierRif: "", docType: extra.docType ?? "factura", docNumber: "1", control: "", category: extra.category ?? "Insumos",
    currency, amount, rate: currency === "USD" ? "500" : "", date: extra.date ?? HOY,
  });
async function texto(el: ReactNode) {
  const stream = await renderToReadableStream(el);
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!-- -->/g, "");
}

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  const id = await setupClinic("Consultorio Reportes", "", { fullName: "Dra. Dueña", username: "duena", password: "clave-larga-1" });
  sesion.token = await createSession(id);
  dueno = (await userBySession(sesion.token))!;
  await sql("insert into clinics (id, name) values ('cli_b','Otro')");
  await sql("insert into users (id, clinic_id, username, full_name, password_hash, role) values ('usr_b','cli_b','otro','Dr. Otro','x','odontologo')");
  ajeno = (await userBySession(await createSession("usr_b")))!;

  // Mes pasado: un pago que después se anula y un gasto en Bs. sin tasa.
  const paciente = await createPatient(dueno, { full_name: "Ana Uno" });
  const viejo = await createCharge(dueno, { patientId: paciente, date: `${PASADO}-05`, rate: "400", items: [{ name: "Limpieza", usd: "40" }], payment: { method: "zelle", amount: "40", rate: "400" } });
  [{ id: anuladoViejo }] = await sql<{ id: string }>("select id from payments where charge_id=$1", [viejo]);
  await voidRecord(dueno, "payment", anuladoViejo, "Anotado por error");
  await gasto(dueno, "1000", "VES", { date: `${PASADO}-06` });

  // Este mes: dos tasas, pago parcial en Bs., un pago anulado, un cobro anulado, gastos con nota de crédito.
  await saveRate(dueno, HOY, "600");
  const dos = await createCharge(dueno, { patientId: paciente, rate: "500", items: [{ name: "Endodoncia", usd: "180" }, { name: "Resina", usd: "20" }] });
  await addPayment(dueno, dos, { method: "pago_movil", amount: "25000", rate: "500" }); // USD 50
  await addPayment(dueno, dos, { method: "zelle", amount: "70", rate: "600" });
  await addPayment(dueno, dos, { method: "efectivo_usd", amount: "10", rate: "600" });
  const [{ id: errado }] = await sql<{ id: string }>("select id from payments where charge_id=$1 and method='efectivo_usd'", [dos]);
  await voidRecord(dueno, "payment", errado, "Duplicado");
  const nulo = await createCharge(dueno, { patientId: paciente, rate: "600", items: [{ name: "Corona", usd: "250" }] });
  await voidRecord(dueno, "charge", nulo, "Paciente equivocado");
  await gasto(dueno, "30", "USD", { category: "Alquiler" });
  await gasto(dueno, "12000", "VES"); // USD 20 a 600
  await gasto(dueno, "3000", "VES", { docType: "nota_credito" }); // −USD 5
  const malo = await gasto(dueno, "99", "USD");
  await voidRecord(dueno, "expense", malo, "Dos veces");

  // El otro consultorio no se mezcla.
  const suyo = await createPatient(ajeno, { full_name: "Paciente Ajeno" });
  await createCharge(ajeno, { patientId: suyo, rate: "600", items: [{ name: "Ajeno", usd: "999" }], payment: { method: "zelle", amount: "500", rate: "600" } });
  await gasto(ajeno, "777", "USD");
}, 60_000);

afterAll(async () => {
  await closeDb();
});

describe("períodos", () => {
  it("compara con lo que toca y aguanta fechas al revés, futuras o basura", () => {
    const r = (p: string, d?: string, h?: string) => rango(p, d, h, "2026-12-24");
    expect([r("hoy").desde, r("hoy").antes]).toEqual(["2026-12-24", ["2026-12-23", "2026-12-23"]]);
    expect([r("semana").desde, r("semana").antes]).toEqual(["2026-12-21", ["2026-12-14", "2026-12-17"]]);
    expect([r("mes").desde, r("mes").antes, r("mes").titulo]).toEqual(["2026-12-01", ["2026-11-01", "2026-11-24"], "Del 1 al 24 de diciembre de 2026"]);
    expect(r("fechas", "2026-11-01", "2026-11-30").antes).toEqual(["2026-10-01", "2026-10-31"]);
    expect([r("fechas", "2027-05-01", "2026-12-10").desde, r("fechas", "2027-05-01", "2026-12-10").hasta]).toEqual(["2026-12-10", "2026-12-24"]);
    expect(r("x", "' or 1=1", "").periodo).toBe("mes");
  });
});

describe("los totales coinciden", () => {
  it("con la Relación del mes: mismo dinero recibido en cada moneda y mismas compras vigentes", async () => {
    const r = rango("mes");
    const t = totales(await movimientos(dueno, r.desde, r.hasta));
    const rel = await monthReport(dueno, MES);
    expect([t.enUsd, t.enBs]).toEqual([rel.totals.received_usd, rel.totals.received_bs]);
    expect([t.enUsd, t.enBs, t.entro]).toEqual([7000, 2_500_000, 12_000]);
    expect(t.gastoBs).toBe(900_000);
    // La relación suma las compras en Bs. (las de USD con su tasa).
    expect(rel.totals.purchases_bs).toBe(t.gastoBs + 30 * 500 * 100);
    expect([t.gasto, t.gastoUsd, t.queda, t.sinTasa]).toEqual([4500, 3000, 7500, 0]);
  });

  it("con Caja: lo recibido hoy por forma de pago y la deuda total", async () => {
    const m = await movimientos(dueno, HOY, HOY);
    const caja = await texto(await CashPage({ searchParams: Promise.resolve({}) }));
    expect(caja).toContain("Bs. 25.000,00");
    expect(caja).toContain("USD 70,00");
    expect(porMetodo(m.pagos).map((g) => [g.nombre, g.items.reduce((s, p) => s + p.amount_cents, 0)])).toEqual([["Zelle", 7000], ["Pago móvil", 2_500_000]]);
    const deben = await deudores(dueno);
    const deCaja = (await chargesWhere(dueno, "true", [])).reduce((s, c) => s + balanceOf(c), 0);
    expect(deben.reduce((s, d) => s + d.usd, 0)).toBe(deCaja);
    expect(caja).toContain("Por cobrar · USD 120,00");
    expect(deben.map((d) => [d.nombre, d.usd])).toEqual([["Ana Uno", 12_000]]);
  });

  it("los tratamientos y las barras suman lo mismo que Entró", async () => {
    const r = rango("mes");
    const m = await movimientos(dueno, r.desde, r.hasta);
    expect(porTratamiento(m.pagos).map((g) => [g.nombre, g.usd])).toEqual([["Endodoncia", 10_800], ["Resina", 1200]]);
    expect((await barras(dueno, r, m.pagos)).reduce((s, b) => s + b.usd, 0)).toBe(totales(m).entro);
    expect(await barras(dueno, rango("hoy"), (await movimientos(dueno, HOY, HOY)).pagos)).toHaveLength(7);
  });

  it("un pago de un período pasado anulado después se indica; sin tasa se dice y no se resta", async () => {
    const r = rango("fechas", `${PASADO}-01`, addDays(`${MES}-01`, -1));
    const m = await movimientos(dueno, r.desde, r.hasta);
    expect([totales(m).entro, totales(m).gasto, totales(m).sinTasa]).toEqual([0, 0, 1]);
    expect(m.anulados.map((p) => [p.id, p.anuladoEl])).toEqual([[anuladoViejo, HOY]]);
    const pantalla = await texto(await ReportsPage({ searchParams: Promise.resolve({ periodo: "fechas", desde: r.desde, hasta: r.hasta }) }));
    expect(pantalla).toContain("Se anuló después 1 pago");
    expect(pantalla).toContain("1 gasto en Bs. sin tasa, no restado");
  });

  it("el gasto en Bs. guarda la tasa de su fecha: corregir la tabla no cambia el reporte", async () => {
    await saveRate(dueno, HOY, "900");
    expect(totales(await movimientos(dueno, HOY, HOY)).gasto).toBe(4500);
    await saveRate(dueno, HOY, "600");
  });
});

describe("pantallas y Excel", () => {
  it("hablan de usted, sin «Caja» ni datos de prueba, y solo de su consultorio", async () => {
    const pantalla = await texto(await ReportsPage({ searchParams: Promise.resolve({}) }));
    expect(pantalla).toContain("Este mes entraron <b>USD 120</b>");
    expect(pantalla).toContain("Le quedaron <b>USD 75</b>");
    expect(pantalla).not.toMatch(/Ajeno|999|‹ Caja|Probar sin datos|ficticio|Toca /);
    const cierre = await texto(await CierrePage({ searchParams: Promise.resolve({}) }));
    for (const t of ["Cierre del día", "Entregado por", "Duplicado", "Paciente equivocado", "Dos veces", "Para cuadrar"]) expect(cierre).toContain(t);
    expect(cierre).not.toContain("Ajeno");
  });

  it("el Excel trae las mismas sumas", async () => {
    const res = await GET(new Request("http://x/api/reportes?periodo=mes"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain(".xlsx");
    expect(parseXlsx(Buffer.from(await res.arrayBuffer())).flat()).toContain("Consultorio Reportes");
    const [resumen, cobros, gastos] = await hojas(dueno, rango("mes"));
    const de = (fila: string) => (resumen.rows.find((f) => f[0] === fila)![1] as { money: number }).money;
    expect([de("Entró (USD)"), de("Gastó (USD)"), de("Le quedó (USD)")]).toEqual([12_000, 4500, 7500]);
    expect(cobros.rows.reduce((s, f) => s + (f[7] as { money: number }).money, 0)).toBe(12_000);
    expect(gastos.rows.reduce((s, f) => s + (f[6] as { money: number }).money, 0)).toBe(4500);
  });

  it("el otro consultorio ve solo lo suyo", async () => {
    const t = totales(await movimientos(ajeno, rango("mes").desde, HOY));
    expect([t.entro, t.gasto]).toEqual([50_000, 77_700]);
    expect((await deudores(ajeno)).map((d) => d.nombre)).toEqual(["Paciente Ajeno"]);
  });
});

describe("privacidad: 30 días", () => {
  it("borra las conversaciones sin actividad y conserva las solicitudes", async () => {
    for (const [id, dias] of [["vieja", 31], ["reciente", 29]] as const) {
      await sql("insert into support_chats (id, clinic_id, user_id, created_at) values ($1,$2,$3, now() - make_interval(days => $4))", [id, dueno.clinicId, dueno.id, dias]);
      await sql("insert into support_messages (id, chat_id, role, body, created_at) values ($1,$2,'usuario','hola', now() - make_interval(days => $3))", [`m_${id}`, id, dias]);
    }
    await sql("insert into support_tickets (id, chat_id, clinic_id, user_id, category, summary) values ('t1','vieja',$1,$2,'otro','resumen')", [dueno.clinicId, dueno.id]);
    await borrarAntiguos();
    expect((await sql<{ id: string }>("select id from support_chats")).map((c) => c.id)).toEqual(["reciente"]);
    expect(await sql("select chat_id from support_tickets")).toEqual([{ chat_id: null }]);
  });
});
