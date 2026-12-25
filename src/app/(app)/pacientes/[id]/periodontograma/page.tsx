import Link from "next/link";
import { notFound } from "next/navigation";
import { abrirPerioAction, preferenciasPerioAction } from "@/app/perio-actions";
import ActionForm from "@/components/ActionForm";
import PatientHeader from "@/components/PatientHeader";
import { getPatient } from "@/lib/patients";
import { examen, resumen } from "@/lib/perio";
import { preferencias, revisiones } from "@/lib/perio-db";
import { requirePermiso } from "@/lib/guardas";
import { formatDateTime } from "@/lib/time";

export default async function PerioPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePermiso("/pacientes/[id]/periodontograma");
  const patient = await getPatient(user, (await params).id);
  if (!patient) notFound();
  const lista = await revisiones(user, patient.id);
  const prefs = await preferencias(user);
  const borrador = lista.find((r) => !r.cerrada);
  const base = `/pacientes/${patient.id}/periodontograma`;

  return (
    <div className="stack">
      <PatientHeader user={user} patient={patient} tab="/periodontograma" />
      <p className="perio-prueba">En prueba: valida los resultados con tu criterio clínico.</p>
      {borrador
        ? <Link className="button primary" href={`${base}/${borrador.id}`}>Continuar el borrador</Link>
        : <ActionForm action={abrirPerioAction.bind(null, patient.id)} submit="Nueva revisión" />}
      {lista.length === 0 && <p className="empty">Sin revisiones todavía.</p>}
      {lista.map((r) => {
        const t = resumen(examen(r.datos));
        return (
          <Link key={r.id} className="card" href={`${base}/${r.id}`}>
            <p className="line"><strong>{formatDateTime(r.cerrada ?? r.creada)}</strong><span className="badge">{r.cerrada ? "Cerrada" : "Borrador"}</span></p>
            <p className="muted small">
              {r.cerrada ? `Firmada por ${r.firmante}` : `Abierta por ${r.autor}`} · {t.sites} sitios · sangrado {t.bop ?? "–"}{t.bop === null ? "" : "%"} · {t.deep} de 6 mm o más
            </p>
            {!r.intacta && <p className="notice error">Advertencia: esta revisión fue alterada fuera de la aplicación.</p>}
          </Link>
        );
      })}
      <details className="card">
        <summary>Preferencias del consultorio</summary>
        <p className="muted small">Cambian cómo se muestra y se recorre. Lo ya anotado no se modifica.</p>
        <ActionForm action={preferenciasPerioAction.bind(null, patient.id)} submit="Guardar preferencias">
          <label>Signo del margen que se muestra
            <select name="signo" defaultValue={prefs.signo}>
              <option value="positivo">Recesión en positivo (+)</option>
              <option value="negativo">Recesión en negativo (−)</option>
            </select>
          </label>
          <label>Orden de sondaje
            <select name="orden" defaultValue={prefs.orden}>
              <option value="arcada">Por arcada (vestibular 18→28, palatino 28→18, lingual 38→48, vestibular 48→38)</option>
              <option value="diente">Por diente (vestibular y luego palatino o lingual)</option>
            </select>
          </label>
          <label>Sangrado, supuración y placa se marcan
            <select name="sangrado" defaultValue={prefs.sangrado}>
              <option value="antes">Antes de anotar el número (sitio activo)</option>
              <option value="despues">Después de anotar el número (sitio recién anotado)</option>
            </select>
          </label>
        </ActionForm>
      </details>
    </div>
  );
}
