import { createPatientAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import PatientFields from "@/components/PatientFields";
import { requirePermiso } from "@/lib/guardas";

export default async function NewPatientPage() {
  await requirePermiso("/pacientes/nuevo");
  return (
    <div className="stack">
      <h1>Nuevo paciente</h1>
      <ActionForm action={createPatientAction} submit="Guardar paciente">
        <PatientFields />
      </ActionForm>
    </div>
  );
}
