import { notFound } from "next/navigation";
import { visitAction } from "@/app/actions";
import VisitForm from "@/components/VisitForm";
import { appointmentById } from "@/lib/appointments";
import { elegibles, medicoDeHoy, medicos } from "@/lib/doctors";
import { getPatient } from "@/lib/patients";
import { requirePermiso } from "@/lib/guardas";

export default async function NewVisitPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ cita?: string }> }) {
  const user = await requirePermiso("/pacientes/[id]/evolucion");
  const patient = await getPatient(user, (await params).id);
  if (!patient) notFound();
  const { cita } = await searchParams;
  const appointment = cita ? await appointmentById(user, cita) : null;
  const linked = appointment?.patient_id === patient.id ? appointment : null;
  const medico = linked ? linked.doctor_id : await medicoDeHoy(user, patient.id);
  return (
    <div className="stack">
      <h1>Nueva evolución</h1>
      <p><strong>{patient.full_name}</strong></p>
      <VisitForm action={visitAction.bind(null, patient.id, linked?.id ?? null)} reason={linked?.reason ?? ""} medicos={user.doctorId ? [] : elegibles(await medicos(user), medico)} medico={medico} />
      {user.doctorId && <p className="muted small">Queda firmada y atendida a su nombre.</p>}
    </div>
  );
}
