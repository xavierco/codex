import { chargesWhere, Payment, paymentsWhere } from "./billing";
import { User, UserError } from "./core";
import { requireAdmin } from "./permisos";
import { sql } from "./db";
import { DOC_TYPES, Expense, expensesBetween, readSupport } from "./expenses";
import { methodOf } from "./money";
import { formatDate } from "./time";
import { buildXlsx, Cell, Sheet } from "./xlsx";
import { zip } from "./zip";

export type SaleLine = {
  date: string; number: string; control: string; kind: "factura" | "nota_credito"; customer: string; customerId: string;
  bs_cents: number; usd_cents: number; rate: string; charge_id: string;
};
export type SaleDay = { date: string; first: string; last: string; total_bs_cents: number };

export type MonthReport = {
  month: string;
  issuer: { name: string; rif: string; address: string };
  salesByDay: SaleDay[];
  sales: SaleLine[];
  purchases: Expense[];
  payments: (Payment & { patient_name: string })[];
  totals: { sales_bs: number; purchases_bs: number; received_usd: number; received_bs: number };
  warnings: string[];
};

export function monthRange(month: string): { from: string; to: string } {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!match) throw new UserError("El mes no es válido.");
  const [year, value] = [Number(match[1]), Number(match[2])];
  const next = value === 12 ? `${year + 1}-01` : `${year}-${String(value + 1).padStart(2, "0")}`;
  return { from: `${month}-01`, to: `${next}-01` };
}

/** Las compras con nota de crédito restan. */
const signed = (e: Expense) => (e.doc_type === "nota_credito" ? -e.bs_cents : e.bs_cents);

export async function monthReport(user: User, month: string): Promise<MonthReport> {
  requireAdmin(user);
  const { from, to } = monthRange(month);
  const [issuer] = await sql<MonthReport["issuer"]>(
    "select coalesce(legal_name,name) as name, coalesce(rif,'') as rif, coalesce(address,'') as address from clinics where id=$1",
    [user.clinicId],
  );

  // Ventas: la factura vigente de cada cobro, y las notas de crédito en el mes en que se emitieron.
  const sales = await sql<SaleLine>(
    `select to_char(i.issued_on,'YYYY-MM-DD') as date, i.number, i.control_number as control, i.kind, c.bill_name as customer,
       c.bill_id as "customerId", c.total_bs_cents as bs_cents, c.total_usd_cents as usd_cents, c.rate::text as rate, c.id as charge_id
     from invoices i join charges c on c.id=i.charge_id
     where i.clinic_id=$1 and i.issued_on >= $2 and i.issued_on < $3
       and i.seq = (select max(x.seq) from invoices x where x.charge_id=i.charge_id and x.kind=i.kind)
     order by i.issued_on, i.number`,
    [user.clinicId, from, to],
  );
  for (const line of sales) {
    const sign = line.kind === "nota_credito" ? -1 : 1;
    line.bs_cents = sign * Number(line.bs_cents);
    line.usd_cents = sign * Number(line.usd_cents);
  }

  const days = new Map<string, SaleLine[]>();
  for (const line of sales) days.set(line.date, [...(days.get(line.date) ?? []), line]);
  const salesByDay: SaleDay[] = [...days].map(([date, lines]) => {
    const numbers = lines.filter((l) => l.kind === "factura").map((l) => l.number).sort((a, b) => a.localeCompare(b, "es", { numeric: true }));
    return { date, first: numbers[0] ?? "", last: numbers.at(-1) ?? "", total_bs_cents: lines.reduce((t, l) => t + l.bs_cents, 0) };
  });

  const purchases = (await expensesBetween(user, from, to)).filter((e) => !e.voided);
  const received = (await paymentsWhere(user, "y.on_date >= $2 and y.on_date < $3", [from, to])).filter((p) => !p.voided);
  const monthCharges = await chargesWhere(user, "c.on_date >= $2 and c.on_date < $3", [from, to]);
  const names = new Map((await chargesWhere(user, "c.id = any($2)", [received.map((p) => p.charge_id)])).map((c) => [c.id, c.patient_name]));

  const warnings: string[] = [];
  const unbilled = monthCharges.filter((c) => !c.voided && !c.invoice_number);
  if (unbilled.length) warnings.push(`${unbilled.length} cobro(s) sin número de factura: no salen en la relación de ventas.`);
  const uncredited = (await chargesWhere(user, "true", [])).filter((c) => c.voided && c.invoice_number && !c.credit_note);
  if (uncredited.length) warnings.push(`${uncredited.length} factura(s) de cobros anulados sin nota de crédito anotada.`);
  const noSupport = purchases.filter((e) => !e.has_support);
  if (noSupport.length) warnings.push(`${noSupport.length} compra(s) sin foto del soporte.`);
  const noRif = purchases.filter((e) => !e.supplier_rif);
  if (noRif.length) warnings.push(`${noRif.length} compra(s) sin RIF del proveedor.`);
  if (!issuer.rif) warnings.push("Falta el RIF del consultorio: complételo en Ajustes.");

  return {
    month,
    issuer,
    salesByDay,
    sales,
    purchases,
    payments: received.map((p) => ({ ...p, patient_name: names.get(p.charge_id) ?? "" })),
    totals: {
      sales_bs: sales.reduce((t, l) => t + l.bs_cents, 0),
      purchases_bs: purchases.reduce((t, e) => t + signed(e), 0),
      received_usd: received.filter((p) => p.currency === "USD").reduce((t, p) => t + p.amount_cents, 0),
      received_bs: received.filter((p) => p.currency === "VES").reduce((t, p) => t + p.amount_cents, 0),
    },
    warnings,
  };
}

const docLabel = (key: string) => DOC_TYPES.find((d) => d.key === key)?.label ?? key;
const money = (cents: number): Cell => ({ money: cents });

export function reportSheets(report: MonthReport): Sheet[] {
  return [
    {
      name: "Resumen",
      header: ["Concepto", "Valor"],
      rows: [
        ["Contribuyente", report.issuer.name],
        ["RIF", report.issuer.rif],
        ["Domicilio fiscal", report.issuer.address],
        ["Mes", report.month],
        ["Ventas facturadas (Bs.)", money(report.totals.sales_bs)],
        ["Compras (Bs.)", money(report.totals.purchases_bs)],
        ["Recibido en USD", money(report.totals.received_usd)],
        ["Recibido en Bs.", money(report.totals.received_bs)],
        ...report.warnings.map((w): Cell[] => ["Pendiente", w]),
      ],
    },
    {
      name: "Relación de ventas",
      header: ["Fecha", "Factura inicial del día", "Factura final del día", "Monto del día (Bs.)"],
      rows: [
        ...report.salesByDay.map((d): Cell[] => [formatDate(d.date), d.first, d.last, money(d.total_bs_cents)]),
        ["TOTAL", "", "", money(report.totals.sales_bs)],
      ],
    },
    {
      name: "Relación de compras",
      header: ["Fecha", "Nº de documento", "Tipo de documento", "Proveedor", "RIF del proveedor", "Monto total (Bs.)", "Nº de control", "Categoría"],
      rows: [
        ...report.purchases.map((e): Cell[] => [formatDate(e.on_date), e.doc_number, docLabel(e.doc_type), e.supplier_name, e.supplier_rif, money(signed(e)), e.control_number, e.category]),
        ["TOTAL", "", "", "", "", money(report.totals.purchases_bs)],
      ],
    },
    {
      name: "Detalle de ventas",
      header: ["Fecha", "Documento", "Número", "Nº de control", "Cliente", "Cédula o RIF", "Monto (Bs.)", "Referencia USD", "Tasa BCV"],
      rows: report.sales.map((l): Cell[] => [
        formatDate(l.date), l.kind === "factura" ? "Factura" : "Nota de crédito", l.number, l.control, l.customer, l.customerId,
        money(l.bs_cents), money(l.usd_cents), { rate: l.rate },
      ]),
    },
    {
      name: "Dinero recibido",
      header: ["Fecha", "Paciente", "Forma de pago", "Moneda", "Monto recibido", "Tasa BCV", "Equivalente Bs.", "Equivalente USD", "Referencia"],
      rows: report.payments.map((p): Cell[] => [
        formatDate(p.on_date), p.patient_name, methodOf(p.method)?.label ?? p.method, p.currency === "VES" ? "Bs." : "USD",
        money(p.amount_cents), { rate: p.rate }, money(p.bs_cents), money(p.usd_cents), p.reference,
      ]),
    },
  ];
}

const safeName = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 40) || "soporte";

/** Todo lo del mes en un solo archivo: la hoja de cálculo y las fotos de los soportes. */
export async function accountantPackage(user: User, month: string): Promise<Buffer> {
  const report = await monthReport(user, month);
  const files: { name: string; data: Uint8Array }[] = [{ name: `relacion-${month}.xlsx`, data: buildXlsx(reportSheets(report)) }];
  let index = 0;
  for (const expense of report.purchases) {
    index++;
    if (!expense.has_support) continue;
    const support = await readSupport(user, expense.id);
    if (!support) continue;
    const extension = support.mime === "application/pdf" ? "pdf" : support.mime.split("/")[1];
    const prefix = String(index).padStart(3, "0");
    files.push({ name: `soportes/${prefix}_${expense.on_date}_${safeName(expense.supplier_name)}.${extension}`, data: support.content });
  }
  return zip(files);
}
