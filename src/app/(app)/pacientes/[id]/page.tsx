import Link from "next/link";
import { notFound } from "next/navigation";
import { addendumAction, referralAction, saveProfileAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import MedicoSelect from "@/components/MedicoSelect";
import { esClinico } from "@/lib/permisos";
import PatientHeader from "@/components/PatientHeader";
import PaperCapture from "@/components/PaperCapture";
import { MAX_HOJAS, misCargas } from "@/lib/documents";
import ReferralCard from "@/components/ReferralCard";
import { patientAppointments } from "@/lib/appointments";
import { ANTECEDENTS } from "@/lib/catalog";
import { atendio, elegibles, firmado, medicoDeHoy, medicos } from "@/lib/doctors";
import { referrals } from "@/lib/referrals";
import { patientHistory } from "@/lib/history";
import { getClinicalProfile, getPatient } from "@/lib/patients";
import { requirePermiso } from "@/lib/guardas";
import { formatDateTime } from "@/lib/time";

const LABELS = [
  ["findings", "Hallazgos"],
  ["diagnosis", "Diagnóstico"],
  ["treatment", "Tratamiento"],
  ["indications", "Indicaciones"],
  ["next_step", "Próximo paso"],
] as const;

export default async function PatientPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ subir?: string }> }) {
  const user = await requirePermiso("/pacientes/[id]");
  const patient = await getPatient(user, (await params).id);
  if (!patient) notFound();
  const dentist = esClinico(user);
  // La asistente entrega la historia en papel sin verla.
  if (!dentist && (await searchParams)?.subir !== undefined) {
    const cargas = await misCargas(user, patient.id);
    return (
      <div className="stack">
        <PatientHeader user={user} patient={patient} tab="" />
        <h2>Historia en papel</h2>
        <p className="muted">Revise las hojas antes de guardar: después solo las ven los médicos.</p>
        <PaperCapture patientId={patient.id} maximo={MAX_HOJAS} entrega />
        {cargas.length > 0 && <h3>Lo que usted ha subido</h3>}
        {cargas.map((c, i) => (
          <div className="line" key={i}>
            <span className="adjunto">{c.anulada ? <s>{c.title}</s> : c.title} · {formatDateTime(new Date(c.created_at))}</span>
            <span className="muted">{c.hojas} {c.hojas === 1 ? "hoja" : "hojas"} · {c.anulada ? "Anulada" : c.hojas < c.total ? `incompleta: faltan ${c.total - c.hojas}` : "guardada"}</span>
          </div>
        ))}
      </div>
    );
  }
  const appointments = await patientAppointments(user, patient.id);
  const profile = dentist ? await getClinicalProfile(user, patient.id) : null;
  const history = dentist ? await patientHistory(user, patient.id) : null;
  const todos = await medicos(user);
  const remisiones = await referrals(user, patient.id);
  const opciones = dentist ? elegibles(todos) : [];
  const desde = opciones.length ? ((await medicoDeHoy(user, patient.id)) ?? "") : "";

  return (
    <div className="stack">
      <PatientHeader user={user} patient={patient} tab="" />
      <div className="actions">
        {dentist && <Link className="button primary" href={`/pacientes/${patient.id}/evolucion`}>Nueva evolución</Link>}
        {dentist && <Link className="button" href={`/pacientes/${patient.id}/papel`}>Historia en papel</Link>}
        {!dentist && <Link className="button primary" href={`/pacientes/${patient.id}?subir`}>Subir historia en papel</Link>}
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

      {opciones.length > 0 && (
        <details className="card">
          <summary>Remitir a otro médico</summary>
          <ActionForm action={referralAction.bind(null, patient.id)} submit="Guardar remisión" resetOnOk>
            {!user.doctorId && <MedicoSelect opciones={opciones} actual={desde} etiqueta="Remite" name="from" />}
            <MedicoSelect opciones={opciones.filter((m) => m.id !== user.doctorId)} actual={opciones.find((m) => m.id !== (user.doctorId ?? desde))?.id} etiqueta="Remitido a" name="to" />
            <label>Motivo <input name="reason" required maxLength={300} /></label>
          </ActionForm>
        </details>
      )}

      {remisiones.length > 0 && (
        <section className="stack">
          <h2>Remisiones</h2>
          {remisiones.map((r) => <ReferralCard key={r.id} referral={r} todos={todos} dentist={dentist} />)}
        </section>
      )}

      {history && (
        <section className="stack">
          <h2>Evoluciones</h2>
          {!history.intact && <p className="notice error">Advertencia: la historia fue alterada fuera de la aplicación.</p>}
          {history.visits.length === 0 && <p className="empty">Sin evoluciones todavía.</p>}
          {history.visits.map((visit) => (
            <article className="card" key={visit.id}>
              <p className="muted">
                {formatDateTime(new Date(visit.created_at))} · {visit.author_name}
                {atendio(todos, visit.doctor_id) && <><br />Atendido por {firmado(todos, visit.doctor_id, visit.doctor_name, visit.doctor_specialty, new Date(visit.created_at))}</>}
              </p>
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
            <span>{formatDateTime(new Date(a.starts_at))} · {a.reason || "Sin motivo"}{atendio(todos, a.doctor_id) ? ` · ${atendio(todos, a.doctor_id)}` : ""}</span>
            <span className="badge">{a.status}</span>
          </p>
        ))}
      </section>
    </div>
  );
}
