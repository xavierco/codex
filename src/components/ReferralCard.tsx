import Link from "next/link";
import { cancelReferralAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import { conEspecialidad, deEntonces, type Medico } from "@/lib/doctors";
import type { Referral } from "@/lib/referrals";
import { dateKey, formatDate, formatDateTime } from "@/lib/time";

type Props = { referral: Referral; todos: Medico[]; dentist: boolean; showPatient?: boolean };

export default function ReferralCard({ referral: r, todos, dentist, showPatient }: Props) {
  // Como estaban al emitirla.
  const nombre = (id: string | null, guardado: string | null, especialidad: string | null) => {
    if (guardado) return conEspecialidad(guardado, especialidad);
    const m = todos.find((x) => x.id === (id ?? ""));
    return m && deEntonces(m, new Date(r.created_at)).nombre;
  };
  return (
    <article className={r.status === "anulada" ? "card voided" : "card"}>
      <div className="split">
        <p>
          {showPatient && <><Link href={`/pacientes/${r.patient_id}`}><strong>{r.patient_name}</strong></Link><br /></>}
          De {nombre(r.from_doctor_id, r.from_name, r.from_specialty)} a <strong>{nombre(r.to_doctor_id, r.to_name, r.to_specialty)}</strong>
        </p>
        <span className="badge">{r.status}</span>
      </div>
      <p>{r.reason}</p>
      <p className="muted small">{formatDate(dateKey(new Date(r.created_at)))}{r.status === "agendada" && r.starts_at ? ` · cita ${formatDateTime(new Date(r.starts_at))}` : ""}</p>
      {r.status === "pendiente" && (
        <div className="actions">
          <Link className="button primary" href={`/citas/nueva?paciente=${r.patient_id}&remision=${r.id}`}>Agendar cita</Link>
          {dentist && <ActionForm action={cancelReferralAction.bind(null, r.id)} submit="Anular" className="inline" buttonClass="button ghost" confirm="¿Anular esta remisión?" />}
        </div>
      )}
    </article>
  );
}
