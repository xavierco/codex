import Link from "next/link";
import { notFound } from "next/navigation";
import { addPaymentAction, invoiceAction } from "@/app/money-actions";
import ActionForm from "@/components/ActionForm";
import Comprobante from "@/components/Comprobante";
import CopyButton from "@/components/CopyButton";
import PaymentForm from "@/components/PaymentForm";
import PrintButton from "@/components/PrintButton";
import VoidForm from "@/components/VoidForm";
import { activeBranches } from "@/lib/branches";
import { balanceOf, getCharge, invoiceText, paymentsWhere } from "@/lib/billing";
import { firmado, medicos } from "@/lib/doctors";
import { hasLogo } from "@/lib/logo";
import { esAdmin } from "@/lib/permisos";
import { formatBs, formatMoney, formatRate, formatUsd, methodOf } from "@/lib/money";
import { tasaDelDia } from "@/lib/rates";
import { requirePermiso } from "@/lib/guardas";
import { dateKey, formatDate } from "@/lib/time";

export default async function ChargePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePermiso("/caja/cobros/[id]");
  const charge = await getCharge(user, (await params).id);
  if (!charge) notFound();
  const payments = await paymentsWhere(user, "y.charge_id = $2", [charge.id]);
  const balance = balanceOf(charge);
  const today = dateKey();
  const tasa = balance ? await tasaDelDia(user, today) : null;
  const path = `/caja/cobros/${charge.id}`;
  const dentist = esAdmin(user);
  const needsCreditNote = !!charge.voided && !!charge.invoice_number;
  const medico = firmado(await medicos(user), charge.doctor_id, charge.doctor_name, charge.doctor_specialty, new Date(charge.created_at));

  const numberForm = (creditNote: boolean) => (
    <ActionForm action={invoiceAction.bind(null, charge.id, creditNote)} submit="Anotar número" resetOnOk>
      <div className="row">
        <label>{creditNote ? "Nº de nota de crédito" : "Nº de factura"} <input name="number" required autoComplete="off" /></label>
        <label>Nº de control <input name="control" autoComplete="off" /></label>
        <label>Fecha <input type="date" name="issued_on" defaultValue={(!creditNote && charge.invoice_date) || today} max={today} required /></label>
      </div>
    </ActionForm>
  );

  return (
    <div className="stack cobro">
      <Comprobante charge={charge} payments={payments} medico={medico} consultorio={user.clinicName} logo={await hasLogo(user.clinicId)} />
      <div className="split">
        <h1>Cobro</h1>
        <PrintButton />
      </div>
      <p><Link href={`/pacientes/${charge.patient_id}`}><strong>{charge.patient_name}</strong></Link> <span className="muted">· {formatDate(charge.on_date)}{medico ? ` · Atendido por ${medico}` : ""}</span></p>
      {charge.voided && <p className="notice error"><strong>Anulado:</strong> {charge.voided}</p>}

      <section className="card stack">
        {charge.items.map((item, i) => (
          <p key={i} className="line"><span>{item.name}</span><span>{formatUsd(item.usd_cents)}</span></p>
        ))}
        <p className="total">Total: {formatUsd(charge.total_usd_cents)} · {formatBs(charge.total_bs_cents)}</p>
        <p className="muted small">Tasa BCV {formatRate(charge.rate)}</p>
        {!charge.voided && <p className={balance ? "notice warn" : "notice ok"}>{balance ? `Debe ${formatUsd(balance)}` : "Pagado"}</p>}
      </section>

      {payments.length > 0 && (
        <section className="stack">
          <h2>Pagos</h2>
          {payments.map((p) => (
            <article key={p.id} className={p.voided ? "card voided" : "card"}>
              <p className="line">
                <span>{formatDate(p.on_date)} · {methodOf(p.method)?.label}{p.reference ? ` · ref. ${p.reference}` : ""}{p.group_id ? " · pago mixto" : ""}</span>
                <strong>{formatMoney(p.amount_cents, p.currency)}</strong>
              </p>
              <p className="muted small">= {p.currency === "USD" ? formatBs(p.bs_cents) : formatUsd(p.usd_cents)} a {formatRate(p.rate)}</p>
              {p.voided ? <p className="muted small">Anulado: {p.voided}</p> : dentist && <VoidForm kind="payment" id={p.id} path={path} label="Anular pago" />}
            </article>
          ))}
        </section>
      )}

      {balance > 0 && (
        <section className="card stack no-print">
          <h2>Registrar pago</h2>
          <p className="muted small">Para abonos o pagos posteriores de este cobro.</p>
          <PaymentForm action={addPaymentAction.bind(null, charge.id)} balance={balance} today={today} tasa={tasa!} sedes={(await activeBranches(user)).map((b) => ({ id: b.id, name: b.name }))} />
        </section>
      )}

      {!charge.voided && (
        <section className={charge.invoice_number ? "card stack" : "card stack no-print"}>
          <h2>Factura</h2>
          {charge.invoice_number ? (
            <>
              <p className="notice ok">Factura {charge.invoice_number}{charge.control_number ? ` · control ${charge.control_number}` : ""} · {formatDate(charge.invoice_date!)}</p>
              <details><summary className="muted small">Ver los datos o corregir el número</summary>
                <CopyButton text={invoiceText(charge)} />
                {numberForm(false)}
              </details>
            </>
          ) : (
            <>
              <p className="muted">Copie estos datos en el portal del SENIAT o en su medio autorizado, y anote aquí el número que le asigne. Esta app no emite facturas.</p>
              <CopyButton text={invoiceText(charge)} />
              {numberForm(false)}
            </>
          )}
        </section>
      )}

      {needsCreditNote && (
        <section className="card stack">
          <h2>Nota de crédito</h2>
          <p className="muted">La factura {charge.invoice_number} ya se emitió: anúlela con una nota de crédito en el mismo medio.</p>
          {charge.credit_note && <p className="notice ok">Nota de crédito {charge.credit_note}</p>}
          {numberForm(true)}
        </section>
      )}

      {!charge.voided && dentist && <VoidForm kind="charge" id={charge.id} path={path} label="Anular este cobro" />}
    </div>
  );
}
