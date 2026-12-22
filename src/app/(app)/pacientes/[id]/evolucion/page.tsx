import { notFound } from "next/navigation";
import { visitAction } from "@/app/actions";
import VisitForm from "@/components/VisitForm";
import { appointmentById } from "@/lib/appointments";
import { getPatient } from "@/lib/patients";
import { requireDentistPage } from "@/lib/session";

export default async function NewVisitPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ cita?: string }> }) {
  const user = await requireDentistPage();
  const patient = await getPatient(user, (await params).id);
  if (!patient) notFound();
  const { cita } = await searchParams;
  const appointment = cita ? await appointmentById(user, cita) : null;
  const linked = appointment?.patient_id === patient.id ? appointment : null;
  return (
    <div className="stack">
      <h1>Nueva evolución</h1>
      <p><strong>{patient.full_name}</strong></p>
      <VisitForm action={visitAction.bind(null, patient.id, linked?.id ?? null)} reason={linked?.reason ?? ""} />
    </div>
  );
}
