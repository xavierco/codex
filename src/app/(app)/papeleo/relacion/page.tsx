import { formatBs, formatUsd } from "@/lib/money";
import PrintButton from "@/components/PrintButton";
import { DOC_TYPES } from "@/lib/expenses";
import { monthReport } from "@/lib/report";
import { requirePermiso } from "@/lib/guardas";
import { addDays, dateKey, formatDate } from "@/lib/time";

export default async function MonthReportPage({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const user = await requirePermiso("/papeleo/relacion");
  const { mes } = await searchParams;
  // Por defecto, el mes que ya cerró: es el que se entrega.
  const previous = addDays(`${dateKey().slice(0, 7)}-01`, -1).slice(0, 7);
  const month = mes && /^\d{4}-(0[1-9]|1[0-2])$/.test(mes) ? mes : previous;
  const report = await monthReport(user, month);
  const label = new Intl.DateTimeFormat("es-VE", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));

  return (
    <div className="stack">
      <h1 className="no-print">Relación del mes</h1>
      <form className="row no-print" action="/papeleo/relacion">
        <input type="month" name="mes" defaultValue={month} aria-label="Mes" />
        <button className="button narrow">Ver mes</button>
      </form>
      <div className="actions no-print">
        <a className="button primary" href={`/api/relacion?mes=${month}&formato=paquete`}>Paquete para el contador (.zip)</a>
        <a className="button" href={`/api/relacion?mes=${month}&formato=excel`}>Solo Excel</a>
        <PrintButton />
      </div>
      {report.warnings.length > 0 && (
        <div className="notice warn no-print">
          <strong>Antes de enviar:</strong>
          <ul>{report.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </div>
      )}

      <section className="card stack sheet">
        <p><strong>{report.issuer.name}</strong><br />RIF: {report.issuer.rif || "________"}<br />{report.issuer.address}</p>
        <p className="muted">Contribuyente formal del IVA · {label}</p>

        <h2>Relación de ventas</h2>
        <table>
          <thead><tr><th>Fecha</th><th>Factura inicial</th><th>Factura final</th><th className="num">Monto del día</th></tr></thead>
          <tbody>
            {report.salesByDay.map((d) => (
              <tr key={d.date}><td>{formatDate(d.date)}</td><td>{d.first}</td><td>{d.last}</td><td className="num">{formatBs(d.total_bs_cents)}</td></tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={3}>Total de ventas</td><td className="num">{formatBs(report.totals.sales_bs)}</td></tr></tfoot>
        </table>

        <h2>Relación de compras</h2>
        <table>
          <thead><tr><th>Fecha</th><th>Documento</th><th>Proveedor y RIF</th><th className="num">Monto</th></tr></thead>
          <tbody>
            {report.purchases.map((e) => (
              <tr key={e.id}>
                <td>{formatDate(e.on_date)}</td>
                <td>{DOC_TYPES.find((d) => d.key === e.doc_type)?.label} {e.doc_number}</td>
                <td>{e.supplier_name}<br /><span className="muted">{e.supplier_rif}</span></td>
                <td className="num">{e.doc_type === "nota_credito" ? "-" : ""}{formatBs(e.bs_cents)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={3}>Total de compras</td><td className="num">{formatBs(report.totals.purchases_bs)}</td></tr></tfoot>
        </table>
      </section>
      <p className="muted small no-print">Recibido en el mes: {formatUsd(report.totals.received_usd)} y {formatBs(report.totals.received_bs)}. El detalle va en el Excel.</p>
    </div>
  );
}
