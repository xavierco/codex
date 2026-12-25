import Link from "next/link";
import { notFound } from "next/navigation";
import { anularPapelAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import Hoja from "@/components/Hoja";
import Icon from "@/components/Icon";
import { paperPages } from "@/lib/documents";
import { getPatient } from "@/lib/patients";
import { requirePermiso } from "@/lib/guardas";
import { formatDate, formatDateTime } from "@/lib/time";

export default async function PaperDocPage({ params }: { params: Promise<{ id: string; doc: string }> }) {
  const user = await requirePermiso("/pacientes/[id]/papel/[doc]");
  const { id, doc } = await params;
  const patient = await getPatient(user, id);
  if (!patient) notFound();
  const pages = await paperPages(user, patient.id, doc);
  if (!pages.length) notFound();
  const [primera] = pages;
  const anulada = !!primera.anulada_en;
  return (
    <div className="stack">
      <div className="split">
        <h1>{anulada ? <s>{primera.title}</s> : primera.title}</h1>
        <Link className="button" href={`/pacientes/${patient.id}/papel${anulada ? "?anuladas" : ""}`}>Volver</Link>
      </div>
      {anulada && <p className="notice error">Anulada por {primera.anulada_por} el {formatDateTime(new Date(primera.anulada_en!))}. Motivo: {primera.motivo}</p>}
      <p className="muted">
        {patient.full_name} · {primera.doc_date ? formatDate(primera.doc_date) : `subido ${formatDateTime(new Date(primera.created_at))}`} · Subido por {primera.subido_por}
        {pages.length < primera.total ? ` · incompleto: faltan ${primera.total - pages.length} hojas` : ""}
      </p>
      {pages.map((p) => (
        // Lo anulado no sale en impresos: solo queda el aviso.
        <section key={p.id} className={anulada ? "stack no-print" : "stack"}>
          <p className="muted small">Hoja {p.page} de {primera.total}</p>
          {p.file_name ? (
            <div className="card">
              <span className="adjunto"><Icon name="file" size={28} /> <strong>{p.file_name}</strong></span>
              <a className="button" href={`/api/archivos/${p.id}`} download>Descargar</a>
            </div>
          ) : p.mime === "application/pdf"
            ? <a className="button" href={`/api/archivos/${p.id}`} target="_blank" rel="noreferrer">Abrir PDF</a>
            : <Hoja src={`/api/archivos/${p.id}`} titulo={`Hoja ${p.page}`} />}
        </section>
      ))}
      {!anulada && (
        <details className="card no-print">
          <summary>Anular esta carga</summary>
          <ActionForm action={anularPapelAction.bind(null, patient.id, doc)} submit="Anular carga" buttonClass="button danger" confirm="¿Anular esta carga? No se borra, pero no se puede deshacer.">
            <p className="muted small">Para una carga puesta en el paciente equivocado o que no debe verse. Queda en «Ver anuladas».</p>
            <label>Motivo <input name="reason" required minLength={3} maxLength={300} /></label>
          </ActionForm>
        </details>
      )}
    </div>
  );
}
