import Link from "next/link";
import { statusAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import Avatar from "@/components/Avatar";
import Icon from "@/components/Icon";
import Llamar, { CopiarNumero } from "@/components/Llamar";
import Reminder, { sinRecordatorio } from "@/components/Reminder";
import type { Appointment } from "@/lib/appointments";
import type { Role } from "@/lib/core";
import type { Medico } from "@/lib/doctors";
import type { MessageData } from "@/lib/messages";
import { formatPhone } from "@/lib/patients";
import { esClinico } from "@/lib/permisos";
import type { Visit } from "@/lib/reminders";
import { RESCHEDULABLE, Status, TRANSITIONS } from "@/lib/statuses";
import { formatTime } from "@/lib/time";

export const VERB: Record<Status, string> = {
  Pendiente: "Quitar confirmación",
  Confirmada: "Confirmó",
  "En camino": "En camino",
  "En sala": "Llegó",
  Atendida: "Marcar atendida",
  "No asistió": "No asistió",
  Cancelada: "Canceló",
  Reprogramada: "",
};

/** Lo que va a la vista, en este orden; el resto de cambios de estado va en «Más». */
const VISIBLES: Status[] = ["Confirmada", "En camino", "No asistió", "En sala", "Cancelada"];

/** La acción que queda a la vista cuando la cita es una fila (temas): el paso siguiente. */
export function accionPrincipal(status: Status, posibles: Status[]): Status | undefined {
  if (status === "En sala") return "Atendida";
  if (status === "Pendiente") return "Confirmada";
  return posibles.includes("En sala") ? "En sala" : undefined;
}

type Cita = Pick<Appointment, "id" | "patient_id" | "patient_name" | "starts_at" | "ends_at" | "status" | "reason"> & { phone?: string | null; provisional?: boolean; branch_name?: string | null };

type Props = {
  appointment: Cita; role: Role; started: boolean; medico?: Medico; cruce?: Pick<Appointment, "starts_at">;
  /** Algo más junto al motivo (p. ej., la deuda). */
  nota?: string;
  /** Con esto, y si la cita está por venir, se ofrece el recordatorio. */
  recordar?: { visit: Visit; data: MessageData };
  /** En los temas la cita es una fila: una acción a la vista y todo lo demás en «Más». */
  fila?: boolean;
  /** Solo con dos o más sedes activas. */
  conSede?: boolean;
};

export default function AppointmentCard({ appointment: a, role, started, medico, cruce, nota, recordar, fila, conSede }: Props) {
  const porLlegar = a.status === "Pendiente" || a.status === "Confirmada" || a.status === "En camino";
  const enSala = a.status === "En sala";
  const posibles = TRANSITIONS[a.status].filter((next) => next !== "No asistió" || started);
  const aLaVista = VISIBLES.filter((next) => {
    if (!posibles.includes(next)) return false;
    if (enSala) return false; // «Confirmada» aquí es deshacer la llegada
    if (next === "Confirmada") return a.status === "Pendiente";
    // Pasada la hora y sin llegar, «No asistió» ocupa el sitio de «En camino».
    return !(next === "En camino" && started && porLlegar);
  });
  if (enSala) aLaVista.push("Atendida");
  if (fila) {
    const principal = accionPrincipal(a.status, posibles);
    aLaVista.splice(0, aLaVista.length, ...(principal && posibles.includes(principal) ? [principal] : []));
  }
  const enMas = posibles.filter((next) => !aLaVista.includes(next));
  const verb = (next: Status) => {
    if (next === "Confirmada" && a.status === "En sala") return "Deshacer llegada";
    if (next === "Confirmada" && a.status === "En camino") return "Deshacer en camino";
    return VERB[next];
  };
  const boton = (next: Status) => (
    <ActionForm
      key={next}
      action={statusAction.bind(null, a.id, next)}
      submit={verb(next)}
      className="inline"
      buttonClass={next === "Cancelada" ? "button danger" : "button"}
      confirm={next === "Cancelada" ? `¿Cancelar la cita de ${a.patient_name}?` : undefined}
    />
  );

  const aviso = recordar && !started && (a.status === "Pendiente" || a.status === "Confirmada") ? recordar : null;
  const kind = aviso && aviso.visit.starts_at.getTime() - Date.now() <= 2 * 3_600_000 ? "2h" : "24h";
  const falta = aviso ? sinRecordatorio(aviso.visit) : null;
  const recordatorio = aviso && !falta ? <Reminder visit={aviso.visit} kind={kind} data={aviso.data} label="Enviar recordatorio" /> : null;
  const enviado = !!aviso?.visit.sent[kind];
  const pedirPermiso = aviso && falta && aviso.visit.whatsapp_opt_in === null;
  const reprogramar = RESCHEDULABLE.includes(a.status) && <Link className="button" href={`/citas/${a.id}`}>Reprogramar cita</Link>;
  const hayMas = enMas.length > 0 || !!a.phone || !!falta || !!(fila && (reprogramar || recordatorio));
  const quien = medico && `${a.status === "Atendida" ? "Atendido por" : "Médico:"} ${medico.nombre}`;

  return (
    <article className={`card cita status-${a.status.replace(/\s/g, "-").toLowerCase()}${fila ? " fila" : ""}`}>
      <div className="split">
        {fila
          ? <p className="time"><b>{formatTime(new Date(a.starts_at))}</b><span>a {formatTime(new Date(a.ends_at))}</span></p>
          : <p className="time"><Icon name="clock" size={16} /> {formatTime(new Date(a.starts_at))} – {formatTime(new Date(a.ends_at))}</p>}
        <div className="cab">
          <span className="badge">{a.status}</span>
          {conSede && a.branch_name && <span className="badge sede">{a.branch_name}</span>}
          {hayMas && (
            <details className="mas">
              <summary>Más <span aria-hidden="true">⋯</span></summary>
              <div>
                {falta && <p className="muted small">Sin recordatorio: {falta.toLowerCase()}.</p>}
                {pedirPermiso && <Reminder visit={aviso.visit} kind={kind} data={aviso.data} label="Enviar recordatorio" />}
                {enMas.map(boton)}
                {fila && !enviado && recordatorio}
                {fila && reprogramar}
                {a.phone && <CopiarNumero phone={a.phone} />}
              </div>
            </details>
          )}
        </div>
      </div>
      <div className="person">
        {fila ? <i className="trata"><Icon name="tooth" size={20} /></i> : <Avatar name={a.patient_name} />}
        <div className="grow">
          <p><Link href={`/pacientes/${a.patient_id}`}><strong>{a.patient_name}</strong></Link></p>
          <p className="muted small">
            {a.reason || "Sin motivo"}{a.provisional ? " · ficha provisional" : ""}{nota ? ` · ${nota}` : ""}
            {fila && medico ? <> · <span className="punto" data-medico={medico.color} />{medico.nombre}</> : null}
            {a.phone && <span className="solo-raton"> · {formatPhone(a.phone)}</span>}
          </p>
        </div>
        {a.phone && (
          <Llamar phone={a.phone} className="icon-button solo-tactil" label={`Llamar ${formatPhone(a.phone)}`} copiar={false}><Icon name="phone" /></Llamar>
        )}
      </div>
      {!fila && medico && (
        <p className="small"><span className="punto" data-medico={medico.color} />{quien}</p>
      )}
      {cruce && <p className="notice warn small">Este paciente tiene otra cita que se cruza, a las {formatTime(new Date(cruce.starts_at))}.</p>}
      {enviado && recordatorio && <p className="small muted">{recordatorio}</p>}
      <div className="cita-botones">
        {esClinico({ role }) && (enSala || a.status === "Atendida") && (
          <Link className="button primary" href={`/pacientes/${a.patient_id}/evolucion?cita=${a.id}`}>Escribir evolución</Link>
        )}
        {!fila && !enviado && recordatorio}
        {aLaVista.map(boton)}
        {!fila && reprogramar}
      </div>
    </article>
  );
}
