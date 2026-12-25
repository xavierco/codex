import { balanceOf, type Charge, type Payment } from "@/lib/billing";
import { formatBs, formatMoney, formatRate, formatUsd, methodOf } from "@/lib/money";
import { formatDate } from "@/lib/time";

const sinMoneda = (cents: number) => formatUsd(cents).slice(4);

/** La hoja que sale al imprimir un cobro (en pantalla no se ve). Control interno: no es una factura. */
export default function Comprobante({ charge, payments, medico, consultorio, logo }: {
  charge: Charge; payments: Payment[]; medico: string | null; consultorio: string; logo: { has: boolean; version: number; showName: boolean };
}) {
  const saldo = balanceOf(charge);
  return (
    <div className="solo-print comprobante">
      <header className="comp-membrete">
        <div className="comp-quien">
          {logo.has && <img src={`/api/clinica/logo?v=${logo.version}`} alt={`Logo de ${consultorio}`} />}
          {(!logo.has || logo.showName) && <strong>{consultorio}</strong>}
        </div>
        <div className="comp-titulo">
          <h1>Comprobante de cobro</h1>
          <p>{formatDate(charge.on_date)}</p>
        </div>
      </header>

      <dl className="comp-datos">
        <dt>Paciente</dt><dd>{charge.patient_name}</dd>
        {medico && <><dt>Atendido por</dt><dd>{medico}</dd></>}
      </dl>

      <table>
        <thead><tr><th>Tratamiento</th><th className="num">Importe USD</th></tr></thead>
        <tbody>
          {charge.items.map((item, i) => <tr key={i}><td>{item.name}</td><td className="num">{sinMoneda(item.usd_cents)}</td></tr>)}
        </tbody>
      </table>

      <div className="comp-resumen">
        <p className="comp-estado">{charge.voided ? "Anulado" : saldo ? "Saldo pendiente" : "Pagado"}</p>
        <dl>
          <dt>Total USD</dt><dd><strong>{formatUsd(charge.total_usd_cents)}</strong></dd>
          <dt>Total Bs</dt><dd>{formatBs(charge.total_bs_cents)}</dd>
          <dt>Tasa BCV</dt><dd>{formatRate(charge.rate)}</dd>
          {saldo > 0 && (
            <>
              <dt>Pagado</dt><dd>{formatUsd(charge.paid_usd_cents)}</dd>
              <dt><strong>Saldo pendiente</strong></dt><dd><strong>{formatUsd(saldo)}</strong></dd>
            </>
          )}
        </dl>
      </div>
      {charge.voided && <p className="comp-motivo">Motivo de la anulación: {charge.voided}</p>}

      {payments.length > 0 && (
        <>
          <h2>Pagos</h2>
          <table>
            <thead><tr><th>Fecha</th><th>Forma</th><th>Referencia</th><th className="num">Monto</th><th className="num">Equivalente</th></tr></thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id} className={p.voided ? "anulado" : undefined}>
                  <td>{formatDate(p.on_date)}</td>
                  <td>{methodOf(p.method)?.label}{p.voided && <><br /><strong>Anulado: {p.voided}</strong></>}</td>
                  <td>{p.reference}</td>
                  <td className="num">{formatMoney(p.amount_cents, p.currency)}</td>
                  <td className="num">{p.currency === "USD" ? formatBs(p.bs_cents) : formatUsd(p.usd_cents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {charge.invoice_number && (
        <p className="comp-dato">
          Factura {charge.invoice_number}{charge.control_number ? ` · control ${charge.control_number}` : ""} · {formatDate(charge.invoice_date!)}
          {charge.credit_note ? ` · Nota de crédito ${charge.credit_note}` : ""}
        </p>
      )}

      <p className="comp-pie">Control interno, no es una factura.</p>
    </div>
  );
}
