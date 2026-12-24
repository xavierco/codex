import { notFound } from "next/navigation";
import { updatePatientAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import PatientFields from "@/components/PatientFields";
import { getPatient } from "@/lib/patients";
import { requirePermiso } from "@/lib/guardas";

export default async function EditPatientPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePermiso("/pacientes/[id]/editar");
  const patient = await getPatient(user, (await params).id);
  if (!patient) notFound();
  return (
    <div className="stack">
      <h1>Editar datos</h1>
      <ActionForm action={updatePatientAction.bind(null, patient.id)} submit="Guardar cambios">
        <PatientFields patient={patient} />
      </ActionForm>
    </div>
  );
}
