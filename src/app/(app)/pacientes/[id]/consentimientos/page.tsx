import { notFound } from "next/navigation";
import { consentAction } from "@/app/actions";
import ConsentForm from "@/components/ConsentForm";
import PatientHeader from "@/components/PatientHeader";
import { listConsents } from "@/lib/documents";
import { getPatient } from "@/lib/patients";
import { requirePermiso } from "@/lib/guardas";
import { ageOn, formatDateTime } from "@/lib/time";

export default async function ConsentPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePermiso("/pacientes/[id]/consentimientos");
  const patient = await getPatient(user, (await params).id);
  if (!patient) notFound();
  const consents = await listConsents(user, patient.id);
  const minor = !!patient.birth_date && ageOn(patient.birth_date) < 18;
  return (
    <div className="stack">
      <PatientHeader user={user} patient={patient} tab="/consentimientos" />
      {consents.map((c) => (
        <details className="card" key={c.id}>
          <summary>{c.title} · {formatDateTime(new Date(c.signed_at))}</summary>
          <p>{c.body}</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="signed" src={c.signature_png} alt={`Firma de ${c.signer_name}`} />
          <p className="muted">{c.signer_name} · C.I. {c.signer_id_number} · {c.relationship}</p>
          <p className="muted small">Huella: {c.hash.slice(0, 16)}</p>
        </details>
      ))}
      <section className="card stack">
        <h2>Nuevo consentimiento</h2>
        <ConsentForm
          action={consentAction.bind(null, patient.id)}
          signerName={minor ? patient.guardian_name ?? "" : patient.full_name}
          signerId={minor || !patient.id_number ? "" : `${patient.id_type}-${patient.id_number}`}
          minor={minor}
        />
      </section>
    </div>
  );
}
