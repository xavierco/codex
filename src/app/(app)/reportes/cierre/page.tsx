import Link from "next/link";
import PrintButton from "@/components/PrintButton";
import { chargesWhere } from "@/lib/billing";
import { requirePermiso } from "@/lib/guardas";
import { bs, completa, larga, movimientos, nombreMetodo, porMetodo, rango, totales, usd } from "@/lib/reportes";
import { dateKey } from "@/lib/time";
import { formatRate } from "@/lib/money";
import "../reportes.css";

const monto = (moneda: string, cents: number) => (moneda === "USD" ? usd(cents) : bs(cents));

export default async function ClosingPage({ searchParams }: { searchParams: Promise<{ dia?: string }> }) {
  const user = await requirePermiso("/reportes/cierre");
  const hoy = dateKey();
  const { dia } = await searchParams;
  const day = rango("fechas", dia ?? hoy, dia ?? hoy, hoy).desde;
  const m = await movimientos(user, day, day);
  const t = totales(m);
  const metodos = porMetodo(m.pagos);
  const despues = (cuando?: string) => (cuando && cuando > day ? ` (anulado después, el ${larga(cuando)})` : "");
  const anulados = [
    ...m.anulados.map((p) => `Pago de ${p.cargo.patient_name} (${usd(p.usd_cents)})${despues(p.anuladoEl)}: ${p.voided}`),
    ...(await chargesWhere(user, "c.on_date = $2", [day])).filter((c) => c.voided).map((c) => `Cobro de ${c.patient_name} (${usd(c.total_usd_cents)}): ${c.voided}`),
    ...m.gastosAnulados.map((e) => `Gasto ${e.supplier_name} (${monto(e.currency, e.amount_cents)}): ${e.voided}`),
  ];

  return (
    <div className="stack rep">
      <div className="split no-print">
        <Link className="button ghost" href="/reportes">‹ Reportes</Link>
        <PrintButton>Imprimir</PrintButton>
      </div>
      <form className="rep-fechas no-print" action="/reportes/cierre" key={day}>
        <label>Día del cierre <input type="date" name="dia" defaultValue={day} max={hoy} required /></label>
        <button className="button primary">Ver</button>
      </form>

      <section className="card rep-hoja">
        <div className="split">
          <div><h1>Cierre del día</h1><p>{completa(day)}</p></div>
          <strong>{user.clinicName}</strong>
        </div>
        <div className="rep-totales">
          <div>Entró<strong>{usd(t.entro)}</strong><span className="muted small">{usd(t.enUsd)} + {bs(t.enBs)}</span></div>
          <div>Gastó<strong>{usd(t.gasto)}</strong><span className="muted small">{usd(t.gastoUsd)} + {bs(t.gastoBs)}</span></div>
          <div>Le quedó<strong>{usd(t.queda)}</strong><span className="muted small">Cobrado menos gastos anotados</span></div>
        </div>
        {t.sinTasa > 0 && <p className="rep-nota">{t.sinTasa === 1 ? "1 gasto en Bs. sin tasa, no restado." : `${t.sinTasa} gastos en Bs. sin tasa, no restados.`}</p>}

        <h2>Lo que entró</h2>
        {m.pagos.length ? (
          <>
            <div className="rep-tabla">
              <table>
                <thead><tr><th>Paciente y tratamiento</th><th>Forma de pago</th><th className="num">Recibido</th><th className="num">Tasa</th><th className="num">En USD</th></tr></thead>
                <tbody>
                  {m.pagos.map((p) => (
                    <tr key={p.id}>
                      <td>{p.cargo.patient_name}<br /><span className="muted small">{p.cargo.items.map((i) => i.name).join(", ")}</span></td>
                      <td>{nombreMetodo(p)}</td>
                      <td className="num">{monto(p.currency, p.amount_cents)}</td>
                      <td className="num">{p.currency === "VES" ? formatRate(p.rate) : "–"}</td>
                      <td className="num">{usd(p.usd_cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <h2>Para cuadrar, por forma de pago</h2>
            <table>
              <tbody>
                {metodos.map((g) => (
                  <tr key={g.nombre}>
                    <td>{g.nombre}</td>
                    <td className="num">{g.items.length} {g.items.length === 1 ? "pago" : "pagos"}</td>
                    <td className="num"><strong>{monto(g.items[0].currency, g.items.reduce((s, p) => s + p.amount_cents, 0))}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ) : <p className="rep-vacio">Todavía no hay cobros este día.</p>}

        <h2>Lo que gastó</h2>
        {m.gastos.length ? (
          <table>
            <tbody>
              {m.gastos.map((e) => (
                <tr key={e.id}>
                  <td>{e.supplier_name}<br /><span className="muted small">{e.category}{e.doc_type === "nota_credito" ? " · nota de crédito, resta" : ""}</span></td>
                  <td className="num">{monto(e.currency, e.amount_cents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="muted">No hay gastos anotados este día.</p>}
        {anulados.length > 0 && (
          <>
            <h2>Anulados (no suman)</h2>
            <ul className="muted small">{anulados.map((x, i) => <li key={i}>{x}</li>)}</ul>
          </>
        )}
        <div className="rep-firmas"><span>Entregado por</span><span>Revisado por</span></div>
      </section>
    </div>
  );
}
