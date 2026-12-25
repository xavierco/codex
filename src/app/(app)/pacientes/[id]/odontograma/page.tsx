import { notFound } from "next/navigation";
import Odontogram from "@/components/Odontogram";
import PatientHeader from "@/components/PatientHeader";
import { toothRecords } from "@/lib/history";
import { chartState } from "@/lib/odontogram";
import { getPatient } from "@/lib/patients";
import { requirePermiso } from "@/lib/guardas";
import { ageOn } from "@/lib/time";

export default async function OdontogramPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePermiso("/pacientes/[id]/odontograma");
  const patient = await getPatient(user, (await params).id);
  if (!patient) notFound();
  const chart = [...chartState(await toothRecords(user, patient.id))];
  return (
    <div className="stack">
      <PatientHeader user={user} patient={patient} tab="/odontograma" />
      <Odontogram patientId={patient.id} chart={chart} child={!!patient.birth_date && ageOn(patient.birth_date) < 9} />
    </div>
  );
}
