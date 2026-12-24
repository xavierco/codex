import Link from "next/link";
import { notFound } from "next/navigation";
import PaperCapture from "@/components/PaperCapture";
import PatientHeader from "@/components/PatientHeader";
import { listPaperDocs, MAX_HOJAS } from "@/lib/documents";
import { getPatient } from "@/lib/patients";
import { requirePermiso } from "@/lib/guardas";
import { formatDate, formatDateTime } from "@/lib/time";

export default async function PaperPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ anuladas?: string }> }) {
  const user = await requirePermiso("/pacientes/[id]/papel");
  const patient = await getPatient(user, (await params).id);
  if (!patient) notFound();
  const ver = (await searchParams)?.anuladas !== undefined;
  const anuladas = await listPaperDocs(user, patient.id, true);
  const docs = ver ? anuladas : await listPaperDocs(user, patient.id);
  return (
    <div className="stack">
      <PatientHeader user={user} patient={patient} tab="/papel" />
      <h2>{ver ? "Historia en papel: anuladas" : "Historia en papel"}</h2>
      {ver ? <p><Link href={`/pacientes/${patient.id}/papel`}>‹ Volver a las vigentes</Link></p> : <PaperCapture patientId={patient.id} maximo={MAX_HOJAS} />}
      {docs.map((d) => (
        <Link key={d.doc_id} className="card" href={`/pacientes/${patient.id}/papel/${d.doc_id}`}>
          <strong>{ver ? <s>{d.title}</s> : d.title}</strong>
          <span className="muted">
            {d.doc_date ? formatDate(d.doc_date) : `Subido ${formatDateTime(new Date(d.created_at))}`} · {d.hojas} {d.hojas === 1 ? "hoja" : "hojas"}
            {d.hojas < d.total ? ` · incompleto: faltan ${d.total - d.hojas}` : ""}
          </span>
          {d.archivos && <span className="muted small adjunto">{d.archivos}</span>}
          <span className="muted small">Subido por {d.subido_por}</span>
          {d.anulada_en && <span className="small">Anulada por {d.anulada_por} el {formatDateTime(new Date(d.anulada_en))}. Motivo: {d.motivo}</span>}
        </Link>
      ))}
      {!ver && anuladas.length > 0 && <p><Link href={`/pacientes/${patient.id}/papel?anuladas`}>Ver anuladas ({anuladas.length})</Link></p>}
    </div>
  );
}
