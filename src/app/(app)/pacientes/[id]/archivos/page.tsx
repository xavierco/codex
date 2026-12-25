import { notFound } from "next/navigation";
import { uploadAction } from "@/app/actions";
import UploadForm from "@/components/UploadForm";
import PatientHeader from "@/components/PatientHeader";
import { FILE_KINDS, listAttachments } from "@/lib/documents";
import { getPatient } from "@/lib/patients";
import { requirePermiso } from "@/lib/guardas";
import { formatDateTime } from "@/lib/time";

export default async function FilesPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePermiso("/pacientes/[id]/archivos");
  const patient = await getPatient(user, (await params).id);
  if (!patient) notFound();
  const files = await listAttachments(user, patient.id);
  return (
    <div className="stack">
      <PatientHeader user={user} patient={patient} tab="/archivos" />
      <div className="card">
        <UploadForm action={uploadAction.bind(null, patient.id)}>
          <label>Foto, radiografía o PDF (máximo 8 MB)
            <input type="file" name="file" accept="image/jpeg,image/png,image/webp,application/pdf" required />
          </label>
          <div className="row">
            <label>Tipo
              <select name="kind">{FILE_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</select>
            </label>
            <label>Descripción <input name="title" placeholder="Periapical 36…" /></label>
          </div>
          <label className="check"><input type="checkbox" name="from_patient" />Lo trajo el paciente (hay que devolverlo si lo pide)</label>
        </UploadForm>
      </div>
      {files.length === 0 && <p className="empty">Sin archivos.</p>}
      <div className="gallery">
        {files.map((file) => (
          <a key={file.id} className="card" href={`/api/archivos/${file.id}`} target="_blank" rel="noreferrer">
            {file.mime.startsWith("image/")
              // Imagen privada servida con sesión: no pasa por el optimizador de Next.
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={`/api/archivos/${file.id}`} alt={file.title} loading="lazy" />
              : <span className="pdf">PDF</span>}
            <strong>{file.title}</strong>
            <span className="muted">{formatDateTime(new Date(file.created_at))}{file.from_patient ? " · del paciente" : ""}</span>
          </a>
        ))}
      </div>
    </div>
  );
}
