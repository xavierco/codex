import Link from "next/link";
import { fetchRateAction, saveRateAction } from "@/app/money-actions";
import ActionForm from "@/components/ActionForm";
import { balanceOf, chargesWhere, paymentsWhere } from "@/lib/billing";
import { formatBs, formatRate, formatUsd, methodOf } from "@/lib/money";
import { rateFor } from "@/lib/rates";
import { requireUser } from "@/lib/session";
import { dateKey, formatDate } from "@/lib/time";

export default async function CashPage() {
  const user = await requireUser();
  const today = dateKey();
  const rate = await rateFor(user, today);
  const payments = (await paymentsWhere(user, "y.on_date = $2", [today])).filter((p) => !p.voided);
  const recent = await chargesWhere(user, "c.on_date >= $2::date - 31", [today]);
  const owing = (await chargesWhere(user, "true", [])).filter((c) => balanceOf(c) > 0);
  const byMethod = new Map<string, number>();
  for (const p of payments) byMethod.set(p.method, (byMethod.get(p.method) ?? 0) + p.amount_cents);

  return (
    <div className="stack">
      <div className="split">
        <h1>Caja</h1>
        <Link className="button primary" href="/caja/cobrar">Nuevo cobro</Link>
      </div>
      <div className="actions">
        <Link className="button" href="/caja/gastos">Gastos y compras</Link>
      </div>

      <section className="card stack">
        <h2>Tasa BCV</h2>
        {rate
          ? <p><strong className="big">{formatRate(rate.rate)}</strong> <span className="muted">Bs. por USD · fecha valor {formatDate(rate.rate_date)} · {rate.source === "bcv" ? "BCV" : "a mano"}</span></p>
          : <p className="notice warn">No hay tasa para hoy.</p>}
        <ActionForm action={fetchRateAction} submit="Traer del BCV" buttonClass="button" />
        <details>
          <summary>Escribirla a mano</summary>
          <ActionForm action={saveRateAction} submit="Guardar tasa" resetOnOk>
            <div className="row">
              <label>Fecha valor <input type="date" name="rate_date" defaultValue={today} required /></label>
              <label>Bs. por USD <input name="rate" inputMode="decimal" required /></label>
            </div>
          </ActionForm>
        </details>
      </section>

      <section className="card stack">
        <h2>Recibido hoy</h2>
        {byMethod.size === 0 && <p className="muted">Todavía nada.</p>}
        {[...byMethod].map(([method, cents]) => (
          <p key={method} className="line">
            <span>{methodOf(method)?.label}</span>
            <strong>{methodOf(method)?.currency === "USD" ? formatUsd(cents) : formatBs(cents)}</strong>
          </p>
        ))}
      </section>

      {owing.length > 0 && (
        <section className="stack list-grid">
          <h2>Por cobrar · {formatUsd(owing.reduce((t, c) => t + balanceOf(c), 0))}</h2>
          {owing.map((c) => (
            <Link key={c.id} className="card" href={`/caja/cobros/${c.id}`}>
              <strong>{c.patient_name}</strong>
              <span className="muted">{formatDate(c.on_date)} · debe {formatUsd(balanceOf(c))} de {formatUsd(c.total_usd_cents)}</span>
            </Link>
          ))}
        </section>
      )}

      <section className="stack list-grid">
        <h2>Cobros del último mes</h2>
        {recent.length === 0 && <p className="empty">Sin cobros.</p>}
        {recent.map((c) => (
          <Link key={c.id} className={c.voided ? "card voided" : "card"} href={`/caja/cobros/${c.id}`}>
            <strong>{c.patient_name}</strong>
            <span className="muted">
              {formatDate(c.on_date)} · {formatUsd(c.total_usd_cents)} · {c.voided ? "anulado" : c.invoice_number ? `factura ${c.invoice_number}` : "sin factura"}
            </span>
          </Link>
        ))}
      </section>
    </div>
  );
}
