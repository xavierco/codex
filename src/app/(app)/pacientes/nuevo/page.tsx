import { createPatientAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import PatientFields from "@/components/PatientFields";

export default function NewPatientPage() {
  return (
    <div className="stack">
      <h1>Nuevo paciente</h1>
      <ActionForm action={createPatientAction} submit="Guardar paciente">
        <PatientFields />
      </ActionForm>
    </div>
  );
}
