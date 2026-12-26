import Link from "next/link";
import { notFound } from "next/navigation";
import { rescheduleAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import Reminder from "@/components/Reminder";
import SlotFields from "@/components/SlotFields";
import { appointmentById, appointmentsOn, cruces } from "@/lib/appointments";
import { listBranches } from "@/lib/branches";
import { elegibles, medicos } from "@/lib/doctors";
import { messageData, visitById } from "@/lib/reminders";
import { freeSlots } from "@/lib/schedule";
import { requirePermiso } from "@/lib/guardas";
import { RESCHEDULABLE } from "@/lib/statuses";
import { dateKey, formatDateTime, formatDay, formatTime } from "@/lib/time";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ nueva?: string; fecha?: string; hora?: string }> };

export default async function ReschedulePage({ params, searchParams }: Props) {
  const user = await requirePermiso("/citas/[id]");
  const visit = await visitById(user, (await params).id);
  if (!visit) notFound();
  const { nueva, fecha, hora } = await searchParams;

  // Recién reprogramada: falta avisar al paciente.
  if (nueva) {
    const cruce = cruces(await appointmentsOn(user, dateKey(visit.starts_at))).get(visit.id);
    return (
      <div className="stack">
        <h1>Cita reprogramada</h1>
        <p><strong>{visit.patient_name}</strong><br />{formatDateTime(visit.starts_at)}</p>
        {cruce && <p className="notice warn">Este paciente tiene otra cita que se cruza, a las {formatTime(new Date(cruce.starts_at))}.</p>}
        <div className="actions">
          <Reminder visit={visit} kind="nueva_fecha" data={await messageData(user, visit)} label="Avisar por WhatsApp" primary />
          <Link className="button" href={`/?dia=${dateKey(visit.starts_at)}`}>Ver en la agenda</Link>
        </div>
      </div>
    );
  }

  const minutes = Math.round((visit.ends_at.getTime() - visit.starts_at.getTime()) / 60_000);
  const allowed = RESCHEDULABLE.includes(visit.status);
  const slots = allowed ? await freeSlots(user, minutes, 6, new Date(), visit.doctor_id) : [];
  const todos = await medicos(user);
  const sedes = await listBranches(user);
  const actual = await appointmentById(user, visit.id);
  const variasSedes = sedes.filter((b) => b.is_active).length >= 2;

  return (
    <div className="stack">
      <h1>Reprogramar cita</h1>
      <p><strong>{visit.patient_name}</strong><br /><span className="muted">Actual: {formatDateTime(visit.starts_at)} · {visit.status}{variasSedes && actual?.branch_name ? ` · ${actual.branch_name}` : ""}</span></p>
      {!allowed && <p className="notice warn">Una cita «{visit.status}» no se puede reprogramar.</p>}
      {slots.length > 0 && (
        <section className="card stack">
          <h2>Horarios libres</h2>
          <div className="actions">
            {slots.map((s) => (
              <Link
                key={`${s.date}${s.time}`}
                className={fecha === s.date && hora === s.time ? "button chip selected" : "button chip"}
                href={`/citas/${visit.id}?fecha=${s.date}&hora=${s.time}`}
                replace
              >
                {formatDay(s.date)}, {formatTime(s.start)}
              </Link>
            ))}
          </div>
          <div className="actions">
            <Reminder visit={visit} kind="reprogramar" data={{ ...(await messageData(user, visit)), slots: slots.slice(0, 3).map((s) => s.start) }} label="Ofrecer 3 horarios por WhatsApp" />
          </div>
        </section>
      )}
      {allowed && (
        <ActionForm key={`${fecha}${hora}`} action={rescheduleAction.bind(null, visit.id)} submit="Guardar nuevo horario">
          <SlotFields date={fecha ?? dateKey()} time={hora} reason={visit.reason} minutes={minutes} ignoreId={visit.id} medicos={elegibles(todos, visit.doctor_id)} medico={visit.doctor_id} sedes={sedes} sede={actual?.branch_id} />
        </ActionForm>
      )}
    </div>
  );
}
