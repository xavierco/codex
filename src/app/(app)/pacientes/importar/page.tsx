import Link from "next/link";
import ImportPatients from "@/components/ImportPatients";
import { requirePermiso } from "@/lib/guardas";

export default async function ImportPatientsPage() {
  await requirePermiso("/pacientes/importar");
  return (
    <div className="stack">
      <div className="split">
        <h1>Importar pacientes</h1>
        <Link className="button" href="/ajustes">Volver</Link>
      </div>
      <div className="card stack">
        <p>Acepta archivos .xlsx o .csv. En Excel use Archivo → Guardar como para elegir el formato.</p>
        <p>Máximo 2000 pacientes y 2 MB por archivo.</p>
        <p>Se importan solo los datos de filiación. Los pacientes que ya existen (misma cédula) se omiten y nunca se sobrescriben. WhatsApp y antecedentes no se importan.</p>
      </div>
      <div className="actions">
        <a className="button" href="/api/pacientes/plantilla?formato=excel">Descargar plantilla Excel</a>
        <a className="button" href="/api/pacientes/plantilla?formato=csv">Descargar plantilla CSV</a>
      </div>
      <ImportPatients />
    </div>
  );
}
