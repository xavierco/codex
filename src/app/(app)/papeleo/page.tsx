import Link from "next/link";
import {
  addDocumentAction, addObligationAction, archiveDocumentAction, completeObligationAction, removeObligationAction, suggestedAction,
} from "@/app/money-actions";
import ActionForm from "@/components/ActionForm";
import UploadForm from "@/components/UploadForm";
import {
  daysUntil, DOCUMENT_NOTICE_DAYS, dueText, listClinicDocuments, listObligations, OBLIGATION_NOTICE_DAYS, REPEATS, SUGGESTED,
} from "@/lib/paperwork";
import { requirePermiso } from "@/lib/guardas";
import { dateKey, formatDate } from "@/lib/time";

export default async function PaperworkPage() {
  const user = await requirePermiso("/papeleo");
  const today = dateKey();
  const obligations = await listObligations(user);
  const documents = await listClinicDocuments(user);
  const missing = SUGGESTED.some((s) => !obligations.some((o) => o.title === s.title));
  const tone = (days: number, notice: number) => (days < 0 ? "notice error" : days <= notice ? "notice warn" : "muted");

  return (
    <div className="stack">
      <h1>Papeleo</h1>
      <Link className="button primary" href="/papeleo/relacion">Relación del mes para el contador</Link>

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

      <section className="stack">
        <h2>Documentos del consultorio</h2>
        <p className="muted small">RIF, permiso sanitario, solvencias, contrato de desechos… Avisa {DOCUMENT_NOTICE_DAYS} días antes de que venzan.</p>
        {documents.map((d) => (
          <article className="card" key={d.id}>
            <strong>{d.title}</strong>
            {d.expires_on
              ? <p className={tone(daysUntil(d.expires_on, today), DOCUMENT_NOTICE_DAYS)}>{formatDate(d.expires_on)} · {dueText(daysUntil(d.expires_on, today))}</p>
              : <p className="muted">Sin vencimiento</p>}
            <div className="actions">
              {d.has_file && <Link className="button" href={`/api/documentos/${d.id}`} target="_blank" prefetch={false}>Ver</Link>}
              <ActionForm action={archiveDocumentAction.bind(null, d.id)} submit="Archivar" className="inline" buttonClass="button ghost" confirm={`¿Archivar «${d.title}»? Al renovarlo, agregue el nuevo.`} />
            </div>
          </article>
        ))}
        <div className="card">
          <UploadForm action={addDocumentAction} submit="Guardar documento" optional>
            <div className="row">
              <label>Documento <input name="title" placeholder="Permiso sanitario" required /></label>
              <label>Vence (si aplica) <input type="date" name="expires" /></label>
            </div>
            <label>Foto o PDF (opcional) <input type="file" name="file" accept="image/jpeg,image/png,image/webp,application/pdf" /></label>
          </UploadForm>
        </div>
      </section>
    </div>
  );
}
