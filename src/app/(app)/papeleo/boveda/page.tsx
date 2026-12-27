import Link from "next/link";
import { addDocumentAction, deleteDocumentAction } from "@/app/money-actions";
import ActionForm from "@/components/ActionForm";
import UploadForm from "@/components/UploadForm";
import { requirePermiso } from "@/lib/guardas";
import { daysUntil, DOCUMENT_CATEGORIES, DOCUMENT_NOTICE_DAYS, dueText, expiryState, listClinicDocuments } from "@/lib/paperwork";
import { formatDate } from "@/lib/time";

const AVISO = { vencido: ["notice error", "Vencido"], por_vencer: ["notice warn", "Próximo a vencer"], vigente: ["muted", "Vigente"] } as const;

export default async function VaultPage() {
  const user = await requirePermiso("/papeleo/boveda");
  const documents = await listClinicDocuments(user);

  return (
    <div className="stack">
      <Link className="button ghost" href="/papeleo">‹ Papeleo</Link>
      <h1>Bóveda documental</h1>
      <p className="muted small">Solo la ven el odontólogo y los Admin. Avisa {DOCUMENT_NOTICE_DAYS} días antes de un vencimiento.</p>

      <details className="card" open={documents.length === 0}>
        <summary>Subir documento</summary>
        <UploadForm action={addDocumentAction} submit="Guardar documento">
          <div className="row">
            <label>Categoría <select name="category" defaultValue="otros">{DOCUMENT_CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</select></label>
            <label>Vence (si aplica) <input type="date" name="expires" /></label>
          </div>
          <label>Nombre <input name="title" required /></label>
          <label>Archivo (PDF, foto o CSV, hasta 8 MB) <input type="file" name="file" accept="image/jpeg,image/png,image/webp,application/pdf,.csv,text/csv" /></label>
        </UploadForm>
      </details>

      {documents.length === 0 && <p className="empty">No hay documentos.</p>}
      {DOCUMENT_CATEGORIES.map((categoria) => {
        const suyos = documents.filter((d) => d.category === categoria.key);
        if (!suyos.length) return null;
        return (
          <section className="stack" key={categoria.key}>
            <h2>{categoria.label}</h2>
            {suyos.map((d) => {
              const estado = expiryState(d.expires_on);
              return (
                <article className="card" key={d.id}>
                  <strong>{d.title}</strong>
                  {estado
                    ? <p className={AVISO[estado][0]}>{AVISO[estado][1]} · {formatDate(d.expires_on!)} · {dueText(daysUntil(d.expires_on!))}</p>
                    : <p className="muted">Sin vencimiento</p>}
                  <div className="actions">
                    {d.has_file && <a className="button" href={`/api/documentos/${d.id}?descargar=1`} download>Descargar</a>}
                    <ActionForm action={deleteDocumentAction.bind(null, d.id)} submit="Borrar" className="inline" buttonClass="button ghost" confirm={`¿Borrar «${d.title}»? El archivo se elimina y no se puede recuperar desde la app.`} />
                  </div>
                </article>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
