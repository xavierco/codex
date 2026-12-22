import { notFound } from "next/navigation";
import { rescheduleAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import SlotFields from "@/components/SlotFields";
import { appointmentById } from "@/lib/appointments";
import { requireUser } from "@/lib/session";
import { dateKey, formatDateTime } from "@/lib/time";

export default async function ReschedulePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const appointment = await appointmentById(user, (await params).id);
  if (!appointment) notFound();
  const minutes = Math.round((new Date(appointment.ends_at).getTime() - new Date(appointment.starts_at).getTime()) / 60_000);
  return (
    <div className="stack">
      <h1>Reprogramar cita</h1>
      <p><strong>{appointment.patient_name}</strong><br /><span className="muted">Actual: {formatDateTime(new Date(appointment.starts_at))} · {appointment.status}</span></p>
      <ActionForm action={rescheduleAction.bind(null, appointment.id)} submit="Guardar nuevo horario">
        <SlotFields date={dateKey()} reason={appointment.reason} minutes={minutes} />
      </ActionForm>
    </div>
  );
}
