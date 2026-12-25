import { audit, newId, User, UserError } from "./core";
import { requireAdmin } from "./permisos";
import { sql, transaction } from "./db";
import { operationDate, operationRate } from "./billing";
import { fechaValorDe, rateFor } from "./rates";
import { detectMime, MAX_FILE_BYTES } from "./documents";
import { bsFromUsd, Currency, parseCents } from "./money";

export const DOC_TYPES = [
  { key: "factura", label: "Factura" },
  { key: "nota_debito", label: "Nota de débito" },
  { key: "nota_credito", label: "Nota de crédito" },
  { key: "recibo", label: "Recibo (sin factura)" },
];
export const EXPENSE_CATEGORIES = ["Insumos", "Laboratorio", "Alquiler", "Servicios", "Equipos", "Nómina", "Impuestos y tasas", "Otros"];

export type Expense = {
  id: string; on_date: string; supplier_name: string; supplier_rif: string; doc_type: string; doc_number: string;
  control_number: string; category: string; currency: Currency; amount_cents: number; rate: string | null; bs_cents: number;
  has_support: boolean; voided: string | null;
};

export type ExpenseInput = {
  date?: string; supplierName: string; supplierRif: string; docType: string; docNumber: string; control: string;
  category: string; currency: string; amount: string; rate: string; support?: Uint8Array;
};

export function addExpense(user: User, input: ExpenseInput) {
  requireAdmin(user);
  const supplier = input.supplierName.trim().slice(0, 120);
  if (supplier.length < 2) throw new UserError("Escriba el nombre del proveedor.");
  if (!DOC_TYPES.some((d) => d.key === input.docType)) throw new UserError("Elija el tipo de documento.");
  const amount = parseCents(input.amount);
  if (!amount) throw new UserError("El monto no es válido.");
  const currency = input.currency === "USD" ? "USD" : "VES";
  const support = input.support?.length ? input.support : null;
  if (support && support.length > MAX_FILE_BYTES) throw new UserError("El soporte supera los 8 MB.");
  const mime = support ? detectMime(support) : null;
  if (support && !mime) throw new UserError("El soporte debe ser una foto (JPG, PNG, WEBP) o un PDF.");
  return transaction(async (query) => {
    const day = operationDate(input.date);
    // En Bs. queda la tasa de su fecha: el reporte en USD no cambia si después se corrige la tabla. Sin tasa, vacía.
    const rate = currency === "USD" ? await operationRate(user, day, input.rate, query) : ((await rateFor(user, day, query))?.rate ?? null);
    const id = newId("gas");
    await query(
      `insert into expenses (id, clinic_id, on_date, supplier_name, supplier_rif, doc_type, doc_number, control_number, category,
         currency, amount_cents, rate, bs_cents, support_mime, support, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [id, user.clinicId, day, supplier, input.supplierRif.trim().toUpperCase().slice(0, 20), input.docType,
        input.docNumber.trim().slice(0, 30), input.control.trim().slice(0, 30), input.category.trim().slice(0, 40),
        currency, amount, rate, currency === "USD" ? bsFromUsd(amount, rate!) : amount, mime, support, user.id],
    );
    await audit(query, user, "gasto_registrado", "expense", id, rate ? await fechaValorDe(user, rate, day, query) : undefined);
    return id;
  });
}

export async function expensesBetween(user: User, from: string, to: string): Promise<Expense[]> {
  requireAdmin(user);
  const rows = await sql<Expense>(
    `select e.id, to_char(e.on_date,'YYYY-MM-DD') as on_date, e.supplier_name, e.supplier_rif, e.doc_type, e.doc_number, e.control_number,
       e.category, e.currency, e.amount_cents, e.rate::text as rate, e.bs_cents, e.support is not null as has_support,
       (select v.reason from voids v where v.kind='expense' and v.target_id=e.id) as voided
     from expenses e where e.clinic_id=$1 and e.on_date >= $2 and e.on_date < $3 order by e.on_date, e.created_at`,
    [user.clinicId, from, to],
  );
  return rows.map((r) => ({ ...r, amount_cents: Number(r.amount_cents), bs_cents: Number(r.bs_cents) }));
}

export async function readSupport(user: User, id: string): Promise<{ mime: string; content: Uint8Array } | null> {
  requireAdmin(user);
  const rows = await sql<{ mime: string; content: Uint8Array }>(
    "select support_mime as mime, support as content from expenses where id=$1 and clinic_id=$2 and support is not null",
    [id, user.clinicId],
  );
  return rows[0] ?? null;
}
