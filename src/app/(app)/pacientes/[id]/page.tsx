import Link from "next/link";
import { notFound } from "next/navigation";
import { addendumAction, saveProfileAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import PatientHeader from "@/components/PatientHeader";
import { patientAppointments } from "@/lib/appointments";
import { ANTECEDENTS } from "@/lib/catalog";
import { patientHistory } from "@/lib/history";
import { getClinicalProfile, getPatient } from "@/lib/patients";
import { requireUser } from "@/lib/session";
import { formatDateTime } from "@/lib/time";

const LABELS = [
  ["findings", "Hallazgos"],
  ["diagnosis", "Diagnóstico"],
  ["treatment", "Tratamiento"],
  ["indications", "Indicaciones"],
  ["next_step", "Próximo paso"],
] as const;

export default async function PatientPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const patient = await getPatient(user, (await params).id);
  if (!patient) notFound();
  const dentist = user.role === "odontologo";
  const appointments = await patientAppointments(user, patient.id);
  const profile = dentist ? await getClinicalProfile(user, patient.id) : null;
  const history = dentist ? await patientHistory(user, patient.id) : null;

  return (
    <div className="stack">
      <PatientHeader user={user} patient={patient} tab="" />
      <div className="actions">
        {dentist && <Link className="button primary" href={`/pacientes/${patient.id}/evolucion`}>Nueva evolución</Link>}
        <Link className="button" href={`/citas/nueva?paciente=${patient.id}`}>Agendar cita</Link>
      </div>

      {profile && (
        <details className="card" open={history?.visits.length === 0}>
          <summary>Antecedentes médicos</summary>
          <ActionForm action={saveProfileAction.bind(null, patient.id)} submit="Guardar antecedentes">
            <div className="checks">
              {ANTECEDENTS.map((a) => (
                <label key={a.key} className="check">
                  <input type="checkbox" name="antecedents" value={a.key} defaultChecked={profile.antecedents.includes(a.key)} />
                  {a.label}
                </label>
              ))}
            </div>
            <label>Alergias <input name="allergies" defaultValue={profile.allergies} /></label>
            <label>Medicamentos que toma <input name="medications" defaultValue={profile.medications} /></label>
            <label>Otros antecedentes <textarea name="antecedent_notes" rows={3} defaultValue={profile.antecedent_notes} /></label>
          </ActionForm>
        </details>
      )}

      {history && (
        <section className="stack">
          <h2>Evoluciones</h2>
          {!history.intact && <p className="notice error">Advertencia: la historia fue alterada fuera de la aplicación.</p>}
          {history.visits.length === 0 && <p className="empty">Sin evoluciones todavía.</p>}
          {history.visits.map((visit) => (
            <article className="card" key={visit.id}>
              <p className="muted">{formatDateTime(new Date(visit.created_at))} · {visit.author_name}</p>
              <h3>{visit.reason}</h3>
              <dl>
                {LABELS.filter(([key]) => visit[key]).map(([key, label]) => (
                  <div key={key}><dt>{label}</dt><dd>{visit[key]}</dd></div>
                ))}
              </dl>
              {history.addenda.filter((n) => n.visit_id === visit.id).map((note) => (
                <p key={note.id} className="addendum">
                  <span className="muted">Nota aclaratoria · {formatDateTime(new Date(note.created_at))} · {note.author_name}</span><br />
                  {note.body}
                </p>
              ))}
              <details>
                <summary>Agregar nota aclaratoria</summary>
                <ActionForm action={addendumAction.bind(null, patient.id, visit.id)} submit="Guardar nota" resetOnOk>
                  <textarea name="body" rows={3} required aria-label="Nota aclaratoria" />
                </ActionForm>
              </details>
            </article>
          ))}
        </section>
      )}

      <section className="stack">
        <h2>Citas</h2>
        {appointments.length === 0 && <p className="empty">Sin citas.</p>}
        {appointments.map((a) => (
          <p key={a.id} className="line">
            <span>{formatDateTime(new Date(a.starts_at))} · {a.reason || "Sin motivo"}</span>
            <span className="badge">{a.status}</span>
          </p>
        ))}
      </section>
    </div>
  );
}
