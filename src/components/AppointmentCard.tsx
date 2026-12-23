import Link from "next/link";
import { statusAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import Avatar from "@/components/Avatar";
import Icon from "@/components/Icon";
import type { Appointment } from "@/lib/appointments";
import type { Role } from "@/lib/core";
import { formatPhone } from "@/lib/patients";
import { RESCHEDULABLE, Status, TRANSITIONS } from "@/lib/statuses";
import { formatTime } from "@/lib/time";

const VERB: Record<Status, string> = {
  Pendiente: "Quitar confirmación",
  Confirmada: "Confirmó",
  "En camino": "En camino",
  "En sala": "Llegó",
  Atendida: "Marcar atendida",
  "No asistió": "No asistió",
  Cancelada: "Cancelar cita",
  Reprogramada: "",
};

export default function AppointmentCard({ appointment: a, role, started }: { appointment: Appointment; role: Role; started: boolean }) {
  // Volver de «En sala» a «Confirmada» es deshacer «Llegó»; de «En camino» a «Confirmada», deshacer «En camino».
  const verb = (next: Status) => {
    if (a.status === "En sala" && next === "Confirmada") return "Deshacer llegada";
    if (a.status === "En camino" && next === "Confirmada") return "Deshacer en camino";
    // Para citas que aún no llegan, «Cancelada» es el botón rápido «No viene».
    if (next === "Cancelada" && (a.status === "Pendiente" || a.status === "Confirmada")) return "No viene";
    return VERB[next];
  };
  const actions = TRANSITIONS[a.status].filter((next) => next !== "No asistió" || started);
  return (
    <article className={`card status-${a.status.replace(/\s/g, "-").toLowerCase()}`}>
      <div className="split">
        <p className="time"><Icon name="clock" size={16} /> {formatTime(new Date(a.starts_at))} – {formatTime(new Date(a.ends_at))}</p>
        <span className="badge">{a.status}</span>
      </div>
      <div className="person">
        <Avatar name={a.patient_name} />
        <div>
          <p><Link href={`/pacientes/${a.patient_id}`}><strong>{a.patient_name}</strong></Link></p>
          <p className="muted small">{a.reason || "Sin motivo"}{a.provisional ? " · ficha provisional" : ""}</p>
        </div>
      </div>
      <div className="actions">
        {role === "odontologo" && (a.status === "En sala" || a.status === "Atendida") && (
          <Link className="button primary" href={`/pacientes/${a.patient_id}/evolucion?cita=${a.id}`}>Escribir evolución</Link>
        )}
        {a.phone && <a className="button" href={`tel:${a.phone}`}>Llamar {formatPhone(a.phone)}</a>}
        {actions.map((next) => (
          <ActionForm
            key={next}
            action={statusAction.bind(null, a.id, next)}
            submit={verb(next)}
            className="inline"
            buttonClass={next === "Cancelada" ? "button danger" : "button"}
            confirm={next === "Cancelada" ? `¿Cancelar la cita de ${a.patient_name}?` : undefined}
          />
        ))}
        {RESCHEDULABLE.includes(a.status) && <Link className="button" href={`/citas/${a.id}`}>Reprogramar</Link>}
      </div>
    </article>
  );
}
