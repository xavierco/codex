/** Carpeta SENIAT mensual y adaptador fiscal. Citadent no emite facturas fiscales ni números de control. */
import { estadoCierre, type LineaCierre } from "./arqueo-calculo";
import { paymentsWhere } from "./billing";
import { audit, type User, UserError } from "./core";
import { sql, transaction } from "./db";
import { formatDate } from "./time";
import { methodOf, METHODS } from "./money";
import { SIN_VERIFICACION } from "./pendientes";
import { requireAdmin } from "./permisos";
import { monthRange, monthReport, reportSheets } from "./report";
import { buildXlsx } from "./xlsx";
import { zip } from "./zip";

export type Movimiento = {
  id: string; on_date: string; cliente: string; cliente_id: string; method: string; currency: "USD" | "VES"; amount_cents: number;
  rate: string; usd_cents: number; bs_cents: number; reference: string; factura: string; control: string;
  verificado_por: string | null; verified_at: Date | null;
};

async function nombreSede(user: User, branchId: string): Promise<string> {
  if (!branchId) return "";
  const [row] = await sql<{ name: string }>("select name from clinic_branches where id=$1 and clinic_id=$2", [branchId, user.clinicId]);
  if (!row) throw new UserError("Sede no encontrada.");
  return row.name;
}

export async function carpetaMensual(user: User, month: string, branchId = "") {
  requireAdmin(user);
  const { from, to } = monthRange(month);
  const sede = await nombreSede(user, branchId);
  const pagos = (await paymentsWhere(user, `y.on_date >= $2 and y.on_date < $3 ${branchId ? "and y.branch_id=$4" : ""}`,
    branchId ? [from, to, branchId] : [from, to])).filter((p) => !p.voided);
  const extra = new Map((await sql<{ id: string; cliente: string; cliente_id: string; factura: string | null; control: string | null; verificado_por: string | null; verified_at: Date | null }>(
    `select y.id, c.bill_name as cliente, c.bill_id as cliente_id, f.number as factura, f.control_number as control, u.full_name as verificado_por, k.verified_at
     from payments y join charges c on c.id=y.charge_id and c.clinic_id=y.clinic_id
     left join lateral (select * from invoices i where i.charge_id=c.id and i.kind='factura' order by i.seq desc limit 1) f on true
     left join payment_verifications k on k.payment_id=y.id
     left join users u on u.id=k.verified_by
     where y.clinic_id=$1 and y.on_date >= $2 and y.on_date < $3`,
    [user.clinicId, from, to],
  )).map((r) => [r.id, r]));
  const movimientos: Movimiento[] = pagos.map((p) => {
    const e = extra.get(p.id)!;
    return {
      id: p.id, on_date: p.on_date, method: p.method, currency: p.currency, amount_cents: p.amount_cents, rate: p.rate,
      usd_cents: p.usd_cents, bs_cents: p.bs_cents, reference: p.reference, cliente: e.cliente, cliente_id: e.cliente_id,
      factura: e.factura ?? "", control: e.control ?? "", verificado_por: e.verificado_por, verified_at: e.verified_at,
    };
  });
  const medios = METHODS.flatMap((m) => {
    const suyos = movimientos.filter((x) => x.method === m.key);
    const suma = (f: (x: Movimiento) => number) => suyos.reduce((t, x) => t + f(x), 0);
    return suyos.length ? [{ method: m.key, label: m.label, currency: m.currency, pagos: suyos.length, amount: suma((x) => x.amount_cents), usd: suma((x) => x.usd_cents), bs: suma((x) => x.bs_cents) }] : [];
  });
  const arqueos = (await sql<{ id: string; on_date: string; branch_name: string; lines: LineaCierre[]; by: string; notes: string }>(
    `select c.id, to_char(c.on_date,'YYYY-MM-DD') as on_date, c.branch_name, c.lines, u.full_name as by, c.notes
     from cash_closings c join users u on u.id=c.created_by
     where c.clinic_id=$1 and c.on_date >= $2 and c.on_date < $3 ${branchId ? "and c.branch_id=$4" : ""} order by c.on_date, c.created_at`,
    branchId ? [user.clinicId, from, to, branchId] : [user.clinicId, from, to],
  )).map((a) => ({ ...a, estado: estadoCierre(a.lines) }));
  const bancarios = movimientos.filter((m) => !SIN_VERIFICACION.includes(m.method));
  const verificados = bancarios.filter((m) => m.verified_at).length;
  return {
    month, sede, movimientos, medios, arqueos,
    total: { usd: movimientos.reduce((t, m) => t + m.usd_cents, 0), bs: movimientos.reduce((t, m) => t + m.bs_cents, 0) },
    verificados, porVerificar: bancarios.length - verificados,
  };
}

/** Texto de una celda: entre comillas y sin fórmulas que Excel pueda ejecutar. */
export const celda = (value: string) => `"${(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value).replace(/"/g, '""')}"`;
const monto = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
/** «;» y coma decimal, con BOM: así abre bien en Excel en español. */
const csv = (filas: string[][]) => `\uFEFF${filas.map((f) => f.map(celda).join(";")).join("\r\n")}\r\n`;

/** El paquete del mes para el contador. Con sede elegida no incluye ventas y compras, que no se separan por sede. */
export async function paqueteMensual(user: User, month: string, branchId = ""): Promise<Buffer> {
  const c = await carpetaMensual(user, month, branchId);
  const files: { name: string; data: Uint8Array | string }[] = [
    { name: `resumen-${month}.csv`, data: csv([
      ["Forma de pago", "Moneda", "Pagos", "Monto recibido", "Equivalente USD", "Equivalente Bs."],
      ...c.medios.map((m) => [m.label, m.currency === "VES" ? "Bs." : "USD", String(m.pagos), monto(m.amount), monto(m.usd), monto(m.bs)]),
      ["TOTAL", "", String(c.movimientos.length), "", monto(c.total.usd), monto(c.total.bs)],
      [],
      ["Pagos verificados", String(c.verificados)],
      ["Pagos por verificar", String(c.porVerificar)],
      ["Sede", c.sede || "Todas"],
    ]) },
    { name: `ingresos-${month}.csv`, data: csv([
      ["Fecha", "Cliente", "Cédula o RIF", "Concepto", "Forma de pago", "Referencia", "Moneda", "Monto recibido", "Equivalente USD", "Tasa BCV", "Equivalente Bs.", "Factura anotada", "Nº de control anotado", "Verificado", "Verificado por", "Fecha de verificación", "Comprobante interno"],
      ...c.movimientos.map((m) => [
        formatDate(m.on_date), m.cliente, m.cliente_id, "Servicios odontológicos", methodOf(m.method)?.label ?? m.method, m.reference, m.currency === "VES" ? "Bs." : "USD",
        monto(m.amount_cents), monto(m.usd_cents), m.rate.replace(".", ","), monto(m.bs_cents), m.factura, m.control,
        SIN_VERIFICACION.includes(m.method) ? "No aplica (efectivo)" : m.verified_at ? "Sí" : "No", m.verificado_por ?? "", m.verified_at ? formatDate(new Date(m.verified_at).toLocaleDateString("en-CA", { timeZone: "America/Caracas" })) : "", m.id,
      ]),
    ]) },
    { name: `arqueos-${month}.csv`, data: csv([
      ["Fecha", "Sede", "Resultado", "Forma de pago", "Esperado", "Contado", "Cerrado por", "Notas"],
      ...c.arqueos.flatMap((a) => a.lines.map((l) => [formatDate(a.on_date), a.branch_name, a.estado, methodOf(l.method)?.label ?? l.method, monto(l.expected), monto(l.counted), a.by, a.notes])),
    ]) },
    { name: "LEEME.txt", data: `Carpeta SENIAT ${month}${c.sede ? ` · sede ${c.sede}` : ""}\r\nSoporte para el contador. Ningún archivo de este paquete es una factura fiscal: Citadent no emite facturas ni números de control.\r\nLos números de factura y control son los que se anotaron a mano, asignados por un medio autorizado por el SENIAT.\r\n` },
  ];
  if (!branchId) files.push({ name: `ventas-y-compras-${month}.xlsx`, data: buildXlsx(reportSheets(await monthReport(user, month))) });
  return zip(files);
}

export const MODOS_FISCALES = [
  { key: "interno", label: "Desactivado: solo comprobante interno" },
  { key: "imprenta_digital", label: "Imprenta digital autorizada" },
  { key: "software_homologado", label: "Software homologado" },
] as const;
export type AdaptadorFiscal = { mode: (typeof MODOS_FISCALES)[number]["key"]; provider_name: string; provider_rif: string; authorization_ref: string };

export async function adaptadorFiscal(user: User): Promise<AdaptadorFiscal> {
  requireAdmin(user);
  const [row] = await sql<AdaptadorFiscal>("select mode, provider_name, provider_rif, authorization_ref from fiscal_adapter_config where clinic_id=$1", [user.clinicId]);
  return row ?? { mode: "interno", provider_name: "", provider_rif: "", authorization_ref: "" };
}

/** Solo guarda datos del proveedor: no hay conexión ni emisión. */
export function guardarAdaptadorFiscal(user: User, input: { mode: string; providerName: string; providerRif: string; authorization: string }) {
  requireAdmin(user);
  const modo = MODOS_FISCALES.find((m) => m.key === input.mode);
  if (!modo) throw new UserError("Elija el tipo de proveedor.");
  const name = input.providerName.trim().slice(0, 120);
  if (modo.key !== "interno" && name.length < 3) throw new UserError("Escriba el nombre del proveedor.");
  return transaction(async (query) => {
    await query(
      `insert into fiscal_adapter_config (clinic_id, mode, provider_name, provider_rif, authorization_ref, updated_by) values ($1,$2,$3,$4,$5,$6)
       on conflict (clinic_id) do update set mode=excluded.mode, provider_name=excluded.provider_name, provider_rif=excluded.provider_rif,
         authorization_ref=excluded.authorization_ref, updated_by=excluded.updated_by, updated_at=now()`,
      [user.clinicId, modo.key, name, input.providerRif.trim().toUpperCase().slice(0, 20), input.authorization.trim().slice(0, 80), user.id],
    );
    await audit(query, user, "adaptador_fiscal", "clinic", user.clinicId, modo.key);
  });
}
