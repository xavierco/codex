import Link from "next/link";
import { listBranches } from "@/lib/branches";
import { requirePermiso } from "@/lib/guardas";
import { formatBs, formatMoney, formatUsd } from "@/lib/money";
import { carpetaMensual } from "@/lib/seniat";
import { dateKey, formatDate } from "@/lib/time";

export default async function SeniatFolderPage({ searchParams }: { searchParams: Promise<{ mes?: string; sede?: string }> }) {
  const user = await requirePermiso("/papeleo/seniat");
  const params = await searchParams;
  const actual = dateKey().slice(0, 7);
  const mes = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.mes ?? "") ? params.mes! : actual;
  const sedes = await listBranches(user);
  const sede = sedes.some((s) => s.id === params.sede) ? params.sede! : "";
  const c = await carpetaMensual(user, mes, sede);

  return (
    <div className="stack">
      <Link className="button ghost" href="/papeleo">‹ Papeleo</Link>
      <h1>Carpeta SENIAT</h1>
      <form className="row" action="/papeleo/seniat" key={`${mes}${sede}`}>
        <label>Mes <input type="month" name="mes" defaultValue={mes} max={actual} required /></label>
        {sedes.length > 1 && (
          <label>Sede
            <select name="sede" defaultValue={sede}>
              <option value="">Todas las sedes</option>
              {sedes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        )}
        <button className="button narrow">Ver</button>
      </form>

      <section className="card stack">
        <h2>Recibido en el mes</h2>
        {c.medios.length === 0 && <p className="muted">No hay cobros.</p>}
        {c.medios.map((m) => (
          <p key={m.method} className="line">
            <span>{m.label} <span className="muted small">· {m.pagos} {m.pagos === 1 ? "pago" : "pagos"}</span></span>
            <strong>{formatMoney(m.amount, m.currency)}</strong>
          </p>
        ))}
        <p className="total">Total: {formatUsd(c.total.usd)} · {formatBs(c.total.bs)}</p>
        <p className="muted small">Cada pago se convierte con la tasa BCV con que se registró.</p>
        <p className="line"><span>Pagos verificados</span><strong>{c.verificados}</strong></p>
        <p className="line"><span>Por verificar</span><strong>{c.porVerificar}</strong></p>
        {c.porVerificar > 0 && <p><Link href="/pendientes#pagos">Verificar pagos</Link></p>}
      </section>

      <a className="button primary" href={`/api/seniat/paquete?mes=${mes}${sede ? `&sede=${sede}` : ""}`} download>Descargar paquete para el contador</a>
      <p className="muted small">
        Archivos CSV de resumen, ingresos y arqueos{sede ? "" : ", y la hoja de ventas y compras"}. No son facturas: Citadent no emite facturas fiscales.
      </p>

      <section className="stack">
        <h2>Arqueos del mes</h2>
        {c.arqueos.length === 0 && <p className="empty">Sin arqueos.</p>}
        {c.arqueos.map((a) => (
          <p key={a.id} className="card line">
            <span>{formatDate(a.on_date)}{a.branch_name ? ` · ${a.branch_name}` : ""}<br /><span className="muted small">{a.by}</span></span>
            <strong>{a.estado}</strong>
          </p>
        ))}
      </section>
    </div>
  );
}
