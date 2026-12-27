import Link from "next/link";
import {
  addObligationAction, completeObligationAction, removeObligationAction, suggestedAction,
} from "@/app/money-actions";
import ActionForm from "@/components/ActionForm";
import {
  daysUntil, dueText, listObligations, OBLIGATION_NOTICE_DAYS, REPEATS, SUGGESTED,
} from "@/lib/paperwork";
import { requirePermiso } from "@/lib/guardas";
import { dateKey, formatDate } from "@/lib/time";

export default async function PaperworkPage() {
  const user = await requirePermiso("/papeleo");
  const today = dateKey();
  const obligations = await listObligations(user);
  const missing = SUGGESTED.some((s) => !obligations.some((o) => o.title === s.title));
  const tone = (days: number, notice: number) => (days < 0 ? "notice error" : days <= notice ? "notice warn" : "muted");

  return (
    <div className="stack">
      <h1>Papeleo</h1>
      <Link className="button primary" href="/papeleo/seniat">Carpeta SENIAT del mes</Link>
      <div className="actions">
        <Link className="button" href="/papeleo/boveda">Bóveda documental</Link>
        <Link className="button" href="/papeleo/relacion">Relación del mes para el contador</Link>
        <Link className="button" href="/papeleo/fiscal">Facturación fiscal</Link>
      </div>

      <section className="stack">
        <h2>Fechas pendientes</h2>
        {obligations.length === 0 && <p className="empty">No hay fechas anotadas.</p>}
        {obligations.map((o) => {
          const days = daysUntil(o.due_on, today);
          return (
            <article className="card" key={o.id}>
              <strong>{o.title}</strong>
              <p className={tone(days, OBLIGATION_NOTICE_DAYS)}>
                {formatDate(o.due_on)} · {dueText(days)} · {REPEATS.find((r) => r.key === o.repeats)?.label.toLowerCase()}
              </p>
              {o.notes && <p className="muted small">{o.notes}</p>}
              <div className="actions">
                <ActionForm action={completeObligationAction.bind(null, o.id, o.due_on)} submit="Ya lo hice" className="inline" buttonClass="button" confirm={`¿Marcar como hecho «${o.title}»?`} />
                <ActionForm action={removeObligationAction.bind(null, o.id)} submit="Quitar" className="inline" buttonClass="button ghost" confirm="¿Quitar esta fecha de la lista?" />
              </div>
            </article>
          );
        })}
        {missing && (
          <div className="card">
            <p className="muted">Puede empezar con las fechas propuestas para un odontólogo independiente y ajustarlas con su contador.</p>
            <ActionForm action={suggestedAction} submit="Agregar fechas propuestas" buttonClass="button" />
          </div>
        )}
        <details className="card">
          <summary>Agregar otra fecha</summary>
          <ActionForm action={addObligationAction} submit="Guardar fecha" resetOnOk>
            <label>Qué hay que hacer <input name="title" required /></label>
            <div className="row">
              <label>Fecha límite <input type="date" name="due" required /></label>
              <label>Se repite <select name="repeats">{REPEATS.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select></label>
            </div>
            <label>Nota <input name="notes" /></label>
          </ActionForm>
        </details>
      </section>

    </div>
  );
}
