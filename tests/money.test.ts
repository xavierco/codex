import { inflateRawSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addAssistant, login, setupClinic, userBySession } from "@/lib/accounts";
import { addPayment, balanceOf, createCharge, getCharge, invoiceText, recordInvoice, saveFiscalData, voidRecord } from "@/lib/billing";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { addExpense, expensesBetween, readSupport } from "@/lib/expenses";
import { bsFromUsd, formatBs, parseCents, parseRate, usdFromBs } from "@/lib/money";
import {
  addClinicDocument, addMonths, addSuggested, completeObligation, listClinicDocuments, listObligations, paperworkAlerts, SUGGESTED,
} from "@/lib/paperwork";
import { createPatient } from "@/lib/patients";
import { parseBcvPage, rateFor, saveAutoRate, saveRate } from "@/lib/rates";
import { accountantPackage, monthRange, monthReport, reportSheets } from "@/lib/report";
import { dateKey } from "@/lib/time";
import { buildXlsx } from "@/lib/xlsx";

let dentist: User;
let assistant: User;
let patientId: string;
const today = dateKey();
const month = today.slice(0, 7);
const photo = new Uint8Array([0xff, 0xd8, 0xff, 0x00, 1, 2, 3]);

/** Abre un ZIP generado por la app, comprobando que se pueda descomprimir. */
function unzip(data: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  let at = 0;
  while (data.readUInt32LE(at) === 0x04034b50) {
    const size = data.readUInt32LE(at + 18);
    const nameLength = data.readUInt16LE(at + 26);
    const name = data.toString("utf8", at + 30, at + 30 + nameLength);
    const start = at + 30 + nameLength;
    files.set(name, inflateRawSync(data.subarray(start, start + size)));
    at = start + size;
  }
  return files;
}

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  const password = "clave-de-prueba-1";
  await setupClinic("Consultorio Test", "", { fullName: "Dra Prueba", username: "dra", password });
  dentist = (await userBySession(await login("dra", password)))!;
  await addAssistant(dentist, { fullName: "Asistente Prueba", username: "asis", password });
  await sql("update users set must_change=false where username='asis'"); // ya cambió la inicial
  assistant = (await userBySession(await login("asis", password)))!;
  patientId = (await createPatient(dentist, { full_name: "Paciente Cobro", id_type: "V", id_number: "1234567" } as never)) as string;
}, 60_000);

afterAll(async () => {
  await closeDb();
});

describe("montos y tasa", () => {
  it("lee montos como se escriben en Venezuela", () => {
    expect(parseCents("1.234,56")).toBe(123456);
    expect(parseCents("1234.5")).toBe(123450);
    expect(parseCents("1.500")).toBe(150000);
    expect(parseCents("20")).toBe(2000);
    expect(parseCents("-3")).toBeNull();
    expect(parseCents("12,345")).toBeNull();
    expect(parseRate("948,46380000")).toBe("948.46380000");
    expect(parseRate("0")).toBeNull();
  });

  it("convierte sin errores de redondeo", () => {
    expect(bsFromUsd(3000, "948.46380000")).toBe(2845391);
    expect(usdFromBs(2845391, "948.46380000")).toBe(3000);
    expect(bsFromUsd(1, "0.50000000")).toBe(1);
    expect(formatBs(2845391)).toBe("Bs. 28.453,91");
  });

  it("lee la portada del BCV", () => {
    const html = `<div id="dolar" class="x"><strong class="strong-tb"> 948,46380000 </strong></div>
      Fecha Valor: <span property="dc:date" datatype="xsd:dateTime" content="2026-12-22T00:00:00-04:00">Jueves</span>`;
    expect(parseBcvPage(html)).toEqual({ rate: "948.46380000", day: "2026-12-22" });
    expect(parseBcvPage("<html>cambió</html>")).toBeNull();
  });

  it("usa la última tasa publicada, pero no una vieja", async () => {
    await saveRate(dentist, "2027-02-05", "100");
    expect((await rateFor(dentist, "2027-02-07"))?.rate_date).toBe("2027-02-05");
    expect(await rateFor(dentist, "2027-02-04")).toBeNull();
    expect(await rateFor(dentist, "2027-02-20")).toBeNull();
  });

  it("la tasa automática no se duplica ni pisa la escrita a mano", async () => {
    const stored = (day: string) => sql("select rate::text as rate, source from fx_rates where rate_date=$1::date", [day]);
    const audits = async () => (await sql("select 1 from audit_log where action='tasa_automatica'")).length;

    expect(await saveAutoRate({ day: "2027-03-05", rate: "110.00000000" })).toBe(1);
    expect(await saveAutoRate({ day: "2027-03-05", rate: "110.00000000" })).toBe(0);
    expect(await stored("2027-03-05")).toEqual([{ rate: "110.00000000", source: "bcv" }]);
    expect(await audits()).toBe(1);
    // El BCV corrige la suya.
    expect(await saveAutoRate({ day: "2027-03-05", rate: "111.00000000" })).toBe(1);
    expect(await stored("2027-03-05")).toEqual([{ rate: "111.00000000", source: "bcv" }]);

    await saveRate(dentist, "2027-03-09", "120");
    expect(await saveAutoRate({ day: "2027-03-09", rate: "130.00000000" })).toBe(0);
    expect(await stored("2027-03-09")).toEqual([{ rate: "120.00000000", source: "manual" }]);
    // Fin de semana o feriado: sigue la última publicada.
    expect((await rateFor(dentist, "2027-03-07"))?.rate).toBe("111.00000000");
  });
});

describe("cobros", () => {
  let chargeId: string;

  it("sin tasa no deja cobrar", async () => {
    await expect(createCharge(assistant, { patientId, rate: "", items: [{ name: "Limpieza", usd: "30" }] })).rejects.toThrow("No hay tasa guardada");
  });

  it("guarda el cobro y un abono en bolívares tal como se recibió", async () => {
    await saveRate(assistant, today, "948,4638");
    chargeId = await createCharge(assistant, {
      patientId,
      rate: "",
      items: [{ name: "Limpieza", usd: "30" }, { name: "", usd: "" }, { name: "Resina", usd: "20,50" }],
      payment: { method: "pago_movil", amount: "10000,00", rate: "", reference: "1234" },
    });
    const charge = (await getCharge(dentist, chargeId))!;
    expect(charge.total_usd_cents).toBe(5050);
    expect(charge.total_bs_cents).toBe(bsFromUsd(3000, "948.4638") + bsFromUsd(2050, "948.4638"));
    expect(charge.bill_id).toBe("V-1234567");
    expect(charge.paid_usd_cents).toBe(usdFromBs(1_000_000, "948.4638"));
    const [payment] = await sql<{ bs: string; currency: string }>("select bs_cents as bs, currency from payments");
    expect([Number(payment.bs), payment.currency]).toEqual([1_000_000, "VES"]);
    expect(invoiceText(charge)).toContain("Contribuyentes Formales del IVA");
    expect(invoiceText(charge)).toContain("Limpieza (E) — Bs. 28.453,91");
  });

  it("no deja pagar de más y cierra el saldo aunque la tasa cambie", async () => {
    await expect(addPayment(dentist, chargeId, { method: "efectivo_usd", amount: "100", rate: "" })).rejects.toThrow("supera el saldo");
    const before = (await getCharge(dentist, chargeId))!;
    const rest = bsFromUsd(balanceOf(before), "1000");
    await addPayment(dentist, chargeId, { method: "punto", amount: (rest / 100).toFixed(2), rate: "1000" });
    const after = (await getCharge(dentist, chargeId))!;
    expect(balanceOf(after)).toBe(0);
    expect(after.total_bs_cents).toBe(before.total_bs_cents);
  });

  it("no se modifica ni se borra: solo se anula", async () => {
    await expect(sql("update charges set total_usd_cents = 1")).rejects.toThrow("no se modifican");
    await expect(sql("delete from payments")).rejects.toThrow("no se modifican");
    expect(() => voidRecord(assistant, "charge", chargeId, "error")).toThrow();
    await expect(voidRecord(dentist, "charge", chargeId, "error")).rejects.toThrow("tiene pagos");
  });

  it("anota el número de factura y la nota de crédito", async () => {
    await recordInvoice(dentist, chargeId, { number: "A-0007", control: "00-000007" });
    await recordInvoice(dentist, chargeId, { number: "A-0008", control: "00-000008" });
    expect((await getCharge(dentist, chargeId))!.invoice_number).toBe("A-0008");

    const other = await createCharge(dentist, { patientId, rate: "", items: [{ name: "Resina", usd: "10" }] });
    await expect(recordInvoice(dentist, other, { number: "A-0008", control: "" })).rejects.toThrow("ya está anotado");
    await recordInvoice(dentist, other, { number: "A-0009", control: "" });
    await expect(recordInvoice(dentist, other, { number: "NC-1", control: "", creditNote: true })).rejects.toThrow("anulado");
    await voidRecord(dentist, "charge", other, "Paciente no se atendió");
    await expect(voidRecord(dentist, "charge", other, "otra vez")).rejects.toThrow("Ya estaba anulado");
    await expect(addPayment(dentist, other, { method: "zelle", amount: "1", rate: "" })).rejects.toThrow("anulado");
    expect((await monthReport(dentist, month)).warnings.join(" ")).toContain("sin nota de crédito");
    await recordInvoice(dentist, other, { number: "NC-1", control: "", creditNote: true });
  });
});

describe("gastos y relación del mes", () => {
  it("guarda el gasto con su soporte y lo convierte si fue en USD", async () => {
    const base = { supplierName: "Depósito Dental", supplierRif: "j-123", docType: "factura", docNumber: "55", control: "00-55", category: "Insumos", rate: "" };
    expect(() => addExpense(assistant, { ...base, currency: "VES", amount: "1" })).toThrow("Solo el odontólogo");
    const id = await addExpense(dentist, { ...base, currency: "USD", amount: "10", support: photo });
    await addExpense(dentist, { ...base, currency: "VES", amount: "1.000,00", docType: "nota_credito" });
    const wrong = await addExpense(dentist, { ...base, currency: "VES", amount: "5" });
    await voidRecord(dentist, "expense", wrong, "duplicado");
    const rows = await expensesBetween(dentist, ...(Object.values(monthRange(month)) as [string, string]));
    expect(rows.find((e) => e.id === id)!.bs_cents).toBe(bsFromUsd(1000, "948.4638"));
    expect([...(await readSupport(dentist, id))!.content]).toEqual([...photo]);
    await expect(readSupport(assistant, id)).rejects.toThrow();
  });

  it("arma la relación: ventas por día, compras y avisos", async () => {
    await saveFiscalData(dentist, { legal_name: "Dra. Prueba", rif: "v-1", address: "Caracas <centro> & este" });
    const report = await monthReport(dentist, month);
    const sale = (await sql<{ total: string }>("select total_bs_cents as total from charges order by created_at limit 1"))[0];
    expect(report.salesByDay).toEqual([{ date: today, first: "A-0008", last: "A-0009", total_bs_cents: Number(sale.total) }]);
    expect(report.sales.map((l) => l.number).sort()).toEqual(["A-0008", "A-0009", "NC-1"]);
    expect(report.purchases).toHaveLength(2);
    expect(report.totals.purchases_bs).toBe(bsFromUsd(1000, "948.4638") - 100_000);
    expect(report.issuer.rif).toBe("V-1");
    await expect(monthReport(assistant, month)).rejects.toThrow();
  });

  it("genera un Excel y el paquete con los soportes", async () => {
    const workbook = unzip(buildXlsx(reportSheets(await monthReport(dentist, month))));
    expect(workbook.get("xl/workbook.xml")!.toString()).toContain('name="Relación de ventas"');
    expect(workbook.get("xl/worksheets/sheet1.xml")!.toString()).toContain("Caracas &lt;centro&gt; &amp; este");
    const files = [...unzip(await accountantPackage(dentist, month)).keys()];
    expect(files[0]).toBe(`relacion-${month}.xlsx`);
    expect(files.filter((f) => f.startsWith("soportes/"))).toHaveLength(1);
  });
});

describe("fechas y documentos", () => {
  it("suma meses respetando el fin de mes", () => {
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2027-02-28", 1)).toBe("2027-03-31");
    expect(addMonths("2027-01-15", 3)).toBe("2027-04-15");
    expect(addMonths("2027-11-10", 3)).toBe("2028-02-10");
  });

  it("propone fechas sin duplicarlas y avanza al cumplirlas", async () => {
    expect(await addSuggested(dentist)).toBe(SUGGESTED.length);
    expect(await addSuggested(dentist)).toBe(0);
    const monthly = (await listObligations(dentist)).find((o) => o.repeats === "mensual")!;
    await completeObligation(dentist, monthly.id, monthly.due_on);
    await expect(completeObligation(dentist, monthly.id, monthly.due_on)).rejects.toThrow("ya se había marcado");
    expect((await listObligations(dentist)).find((o) => o.id === monthly.id)!.due_on).toBe(addMonths(monthly.due_on, 1));
  });

  it("avisa de lo que vence y no muestra nada a la asistente", async () => {
    await addClinicDocument(dentist, { title: "Permiso sanitario", expires: "2027-03-01" });
    await addClinicDocument(dentist, { title: "Contrato de desechos", expires: "2028-01-01", file: photo });
    const alerts = await paperworkAlerts(dentist, "2027-01-20");
    expect(alerts.join(" ")).toContain("Permiso sanitario: vence en 40 días.");
    expect(alerts.join(" ")).not.toContain("desechos");
    expect(await listClinicDocuments(dentist)).toHaveLength(2);
    await expect(paperworkAlerts(assistant)).rejects.toThrow();
  });
});
