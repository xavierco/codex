import Link from "next/link";
import ArqueoForm from "@/components/ArqueoForm";
import PrintButton from "@/components/PrintButton";
import { arqueoDelDia, cierres } from "@/lib/arqueo";
import { estadoCierre, textoDiferencia } from "@/lib/arqueo-calculo";
import { listBranches } from "@/lib/branches";
import { requirePermiso } from "@/lib/guardas";
import { formatBs, formatMoney, formatUsd, METHODS, methodOf } from "@/lib/money";
import { dateKey, formatDate, formatDateTime, isDateKey } from "@/lib/time";

export default async function CashCountPage({ searchParams }: { searchParams: Promise<{ dia?: string; sede?: string }> }) {
  const user = await requirePermiso("/caja/arqueo");
  const params = await searchParams;
  const hoy = dateKey();
  const dia = params.dia && isDateKey(params.dia) && params.dia <= hoy ? params.dia : hoy;
  const sedes = await listBranches(user);
  const sede = sedes.some((s) => s.id === params.sede) ? params.sede! : "";
  const { medios, total } = await arqueoDelDia(user, dia, sede);
  const historial = await cierres(user, sede);
  // Un pago anotado o anulado después del cierre cambia lo esperado: se avisa.
  const ultimo = historial.find((c) => c.on_date === dia && (c.branch_id ?? "") === sede);
  const cambio = ultimo && METHODS.some((m) => (medios.find((x) => x.method === m.key)?.amount ?? 0) !== (ultimo.lines.find((l) => l.method === m.key)?.expected ?? 0));
  const renglon = (m: (typeof METHODS)[number]) => ({ method: m.key, label: m.label, currency: m.currency, expected: medios.find((x) => x.method === m.key)?.amount ?? 0 });
  const principal = (key: string) => key === "efectivo_usd" || key === "efectivo_bs" || medios.some((m) => m.method === key);

  return (
    <div className="stack">
      <div className="split no-print">
        <Link className="button ghost" href="/caja">‹ Caja</Link>
        <PrintButton>Imprimir</PrintButton>
      </div>
      <h1>Arqueo de caja</h1>
      <form className="row no-print" action="/caja/arqueo" key={`${dia}${sede}`}>
        <label>Día <input type="date" name="dia" defaultValue={dia} max={hoy} required /></label>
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
        <h2>Cobrado el {formatDate(dia)}</h2>
        {medios.length === 0 && <p className="muted">No hay cobros.</p>}
        {medios.map((m) => (
          <p key={m.method} className="line">
            <span>{m.label} <span className="muted small">· {m.pagos} {m.pagos === 1 ? "pago" : "pagos"}</span></span>
            <strong>{formatMoney(m.amount, m.currency)}</strong>
          </p>
        ))}
        <p className="line"><span>Recibido en USD</span><strong>{formatUsd(total.enUsd)}</strong></p>
        <p className="line"><span>Recibido en Bs.</span><strong>{formatBs(total.enBs)}</strong></p>
        <p className="total">Total del día: {formatUsd(total.equivUsd)} · {formatBs(total.equivBs)}</p>
        <p className="muted small">El total convierte cada pago a la tasa BCV con la que se registró. Solo incluye cobros: no resta gastos.</p>
      </section>

      {cambio && <p className="notice warn">Los cobros de este día cambiaron después del último cierre. Vuelva a contar y guarde otro.</p>}

      <section className="card stack no-print">
        <h2>Contar y cerrar</h2>
        <p className="muted small">Cuente solo lo cobrado ese día, sin el fondo de caja. En Zelle, pago móvil, punto y transferencias, anote lo que ve en la cuenta.</p>
        <ArqueoForm key={`${dia}${sede}`} dia={dia} sede={sede} renglones={METHODS.filter((m) => principal(m.key)).map(renglon)} otros={METHODS.filter((m) => !principal(m.key)).map(renglon)} />
      </section>

      <section className="stack">
        <h2>Cierres guardados</h2>
        {historial.length === 0 && <p className="empty">Sin cierres.</p>}
        {historial.map((c) => (
          <details key={c.id} className="card">
            <summary>{formatDate(c.on_date)}{c.branch_name ? ` · ${c.branch_name}` : ""} · {estadoCierre(c.lines)}</summary>
            <p className="muted small">{formatDateTime(new Date(c.created_at))} · {c.by}</p>
            {c.lines.map((l) => (
              <p key={l.method} className="line">
                <span>{methodOf(l.method)?.label}<br /><span className="muted small">esperado {formatMoney(l.expected, l.currency)} · contado {formatMoney(l.counted, l.currency)}</span></span>
                <strong>{textoDiferencia(l.counted - l.expected, l.currency)}</strong>
              </p>
            ))}
            {c.notes && <p>{c.notes}</p>}
          </details>
        ))}
      </section>
    </div>
  );
}
