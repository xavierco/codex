import Link from "next/link";
import { fetchRateAction, saveRateAction } from "@/app/money-actions";
import ActionForm from "@/components/ActionForm";
import BarrasDia from "@/components/BarrasDia";
import { balanceOf, type Charge, chargesWhere, paymentsWhere } from "@/lib/billing";
import { formatBs, formatRate, formatUsd, methodOf } from "@/lib/money";
import { rateFor, siguienteTasa, tasaDelDia } from "@/lib/rates";
import { getPatient } from "@/lib/patients";
import { puede } from "@/lib/permisos";
import { barras, rango, usd } from "@/lib/reportes";
import { temaActual } from "@/lib/tema-actual";
import { requirePermiso } from "@/lib/guardas";
import { dateKey, formatDate, formatDay } from "@/lib/time";
import "../reportes/reportes.css";

export default async function CashPage({ searchParams }: { searchParams: Promise<{ paciente?: string }> }) {
  const user = await requirePermiso("/caja");
  const { paciente } = await searchParams;
  const patient = paciente ? await getPatient(user, paciente) : null;
  // Recibido, deuda total, cobros del mes y gastos son del dueño: a la asistente ni se le calculan.
  const totales = puede(user, "ver:totales-caja");
  const today = dateKey();
  const rate = await rateFor(user, today);
  const sinTasa = rate ? "" : (await tasaDelDia(user, today)).aviso;
  const proxima = await siguienteTasa(user, today);
  const payments = totales ? (await paymentsWhere(user, "y.on_date = $2", [today])).filter((p) => !p.voided) : [];
  const recent = totales ? await chargesWhere(user, "c.on_date >= $2::date - 31", [today]) : [];
  const delPaciente = patient ? await chargesWhere(user, "c.patient_id = $2", [patient.id]) : [];
  const owing = (await chargesWhere(user, "true", [])).filter((c) => balanceOf(c) > 0);
  // La gráfica de los temas sale de Reportes: solo se calcula para quien ya puede abrirlos.
  const dias = puede(user, "/reportes") && (await temaActual()) !== "white" ? await barras(user, rango("hoy", undefined, undefined, today), []) : null;
  const masQueAyer = dias ? dias[dias.length - 1].usd - dias[dias.length - 2].usd : 0;
  const byMethod = new Map<string, number>();
  for (const p of payments) byMethod.set(p.method, (byMethod.get(p.method) ?? 0) + p.amount_cents);
  const cobro = (c: Charge) => (
    <Link key={c.id} className={c.voided ? "card voided" : "card"} href={`/caja/cobros/${c.id}`}>
      <strong>{c.patient_name}</strong>
      <span className="muted">
        {formatDate(c.on_date)} · {formatUsd(c.total_usd_cents)} · {c.voided ? "anulado" : c.invoice_number ? `factura ${c.invoice_number}` : "sin factura"}
        {balanceOf(c) > 0 ? ` · debe ${formatUsd(balanceOf(c))}` : ""}
      </span>
    </Link>
  );

  return (
    <div className="stack caja">
      <div className="split">
        <h1>Caja</h1>
        <Link className="button primary" href="/caja/cobrar">Nuevo cobro</Link>
      </div>
      {puede(user, "/caja/gastos") && (
        <div className="actions">
          <Link className="button" href="/caja/gastos">Gastos y compras</Link>
          <Link className="button" href="/caja/arqueo">Arqueo de caja</Link>
          <Link className="button" href="/pendientes#pagos">Pagos por verificar</Link>
        </div>
      )}

      {patient && (
        <section className="stack list-grid">
          <h2>Cobros de {patient.full_name}</h2>
          {delPaciente.length === 0 && <p className="empty">Sin cobros.</p>}
          {delPaciente.map(cobro)}
          <p><Link href={`/pacientes/${patient.id}`}>Volver a la ficha</Link></p>
        </section>
      )}

      <section className="card stack caja-tasa">
        <h2>Tasa BCV</h2>
        {rate
          ? <p><strong className="big">{formatRate(rate.rate)}</strong> <span className="muted">Bs. por USD · fecha valor {formatDate(rate.rate_date)} · {rate.source === "bcv" ? "BCV" : "a mano"}</span></p>
          : <p className="notice warn">{sinTasa}</p>}
        {proxima && (
          <p>Próxima: {formatRate(proxima.rate)} desde el {formatDay(proxima.rate_date).split(",")[0]} {formatDate(proxima.rate_date).slice(0, 5)}{proxima.source === "manual" ? " · a mano" : ""}</p>
        )}
        <p className="muted small">Se actualiza sola todos los días con la tasa oficial del BCV.</p>
        <ActionForm action={fetchRateAction} submit="Actualizar ahora" buttonClass="button" />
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

      {totales && (
        <section className="card stack caja-hoy">
          <h2>Recibido hoy</h2>
          {byMethod.size === 0 && <p className="muted">Todavía nada.</p>}
          {[...byMethod].map(([method, cents]) => (
            <p key={method} className="line">
              <span>{methodOf(method)?.label}</span>
              <strong>{methodOf(method)?.currency === "USD" ? formatUsd(cents) : formatBs(cents)}</strong>
            </p>
          ))}
        </section>
      )}

      {dias && (
        <section className="card stack caja-dias">
          <h2>Entró por día</h2>
          <p><strong className="big">{usd(dias.reduce((t, d) => t + d.usd, 0))}</strong> <span className="muted small">en los últimos 7 días · hoy {masQueAyer ? `${usd(Math.abs(masQueAyer))} ${masQueAyer > 0 ? "más" : "menos"} que ayer` : "igual que ayer"}</span></p>
          <BarrasDia barras={dias} />
        </section>
      )}

      {owing.length > 0 && (
        <section className="stack list-grid caja-porcobrar">
          <h2>Por cobrar{totales ? ` · ${formatUsd(owing.reduce((t, c) => t + balanceOf(c), 0))}` : ""}</h2>
          {owing.map((c) => (
            <Link key={c.id} className="card" href={`/caja/cobros/${c.id}`}>
              <strong>{c.patient_name}</strong>
              <span className="muted">{formatDate(c.on_date)} · debe {formatUsd(balanceOf(c))} de {formatUsd(c.total_usd_cents)}</span>
            </Link>
          ))}
        </section>
      )}

      {totales && (
        <section className="stack list-grid caja-mes">
          <h2>Cobros del último mes</h2>
          {recent.length === 0 && <p className="empty">Sin cobros.</p>}
          {recent.map(cobro)}
        </section>
      )}
    </div>
  );
}
