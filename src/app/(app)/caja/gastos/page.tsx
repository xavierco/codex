import Link from "next/link";
import { addExpenseAction } from "@/app/money-actions";
import UploadForm from "@/components/UploadForm";
import VoidForm from "@/components/VoidForm";
import { DOC_TYPES, EXPENSE_CATEGORIES, expensesBetween } from "@/lib/expenses";
import { formatBs, formatMoney, formatRate } from "@/lib/money";
import { rateFor } from "@/lib/rates";
import { monthRange } from "@/lib/report";
import { requireUser } from "@/lib/session";
import { dateKey, formatDate } from "@/lib/time";

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const user = await requireUser();
  const today = dateKey();
  const { mes } = await searchParams;
  const month = mes && /^\d{4}-(0[1-9]|1[0-2])$/.test(mes) ? mes : today.slice(0, 7);
  const { from, to } = monthRange(month);
  const expenses = await expensesBetween(user, from, to);
  const rate = await rateFor(user, today);
  const dentist = user.role === "odontologo";
  const total = expenses.filter((e) => !e.voided).reduce((t, e) => t + (e.doc_type === "nota_credito" ? -e.bs_cents : e.bs_cents), 0);

  return (
    <div className="stack">
      <h1>Gastos y compras</h1>
      <div className="card">
        <UploadForm action={addExpenseAction} submit="Guardar gasto" optional>
          <label>Proveedor <input name="supplier_name" required /></label>
          <div className="row">
            <label>RIF <input name="supplier_rif" placeholder="J-12345678-9" /></label>
            <label>Fecha <input type="date" name="date" defaultValue={today} max={today} required /></label>
          </div>
          <div className="row">
            <label>Documento <select name="doc_type">{DOC_TYPES.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}</select></label>
            <label>Número <input name="doc_number" /></label>
            <label>Nº de control <input name="control" /></label>
          </div>
          <div className="row">
            <label>Monto total <input name="amount" inputMode="decimal" required /></label>
            <label className="narrow">Moneda <select name="currency"><option value="VES">Bs.</option><option value="USD">USD</option></select></label>
            <label>Tasa (solo USD) <input name="rate" inputMode="decimal" defaultValue={rate ? formatRate(rate.rate) : ""} /></label>
          </div>
          <label>Categoría <select name="category">{EXPENSE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
          <label>Foto o PDF del soporte <input type="file" name="file" accept="image/jpeg,image/png,image/webp,application/pdf" /></label>
        </UploadForm>
      </div>

      <form className="row" action="/caja/gastos">
        <input type="month" name="mes" defaultValue={month} aria-label="Mes" />
        <button className="button narrow">Ver mes</button>
      </form>
      <p><strong>Total del mes: {formatBs(total)}</strong></p>
      {expenses.length === 0 && <p className="empty">Sin gastos en este mes.</p>}
      {expenses.map((e) => (
        <article key={e.id} className={e.voided ? "card voided" : "card"}>
          <p className="line"><strong>{e.supplier_name}</strong><strong>{formatMoney(e.amount_cents, e.currency)}</strong></p>
          <p className="muted small">
            {formatDate(e.on_date)} · {DOC_TYPES.find((d) => d.key === e.doc_type)?.label} {e.doc_number} · {e.category}
            {e.currency === "USD" ? ` · ${formatBs(e.bs_cents)}` : ""}
          </p>
          {dentist && e.has_support && <Link href={`/api/gastos/${e.id}`} target="_blank" prefetch={false}>Ver soporte</Link>}
          {e.voided ? <p className="muted small">Anulado: {e.voided}</p> : dentist && <VoidForm kind="expense" id={e.id} path="/caja/gastos" />}
        </article>
      ))}
    </div>
  );
}
