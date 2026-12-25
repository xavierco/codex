import { notFound } from "next/navigation";
import { notaPerioAction } from "@/app/perio-actions";
import ActionForm from "@/components/ActionForm";
import PerioEditor from "@/components/PerioEditor";
import { ANTECEDENTS } from "@/lib/catalog";
import { elegibles, firmado, medicoDeHoy, medicos } from "@/lib/doctors";
import { getClinicalProfile, getPatient } from "@/lib/patients";
import { notas, preferencias, revisiones } from "@/lib/perio-db";
import { requirePermiso } from "@/lib/guardas";
import { dateKey, formatDate, formatDateTime } from "@/lib/time";

export default async function PerioExamPage({ params }: { params: Promise<{ id: string; exam: string }> }) {
  const user = await requirePermiso("/pacientes/[id]/periodontograma/[exam]");
  const { id, exam } = await params;
  const patient = await getPatient(user, id);
  if (!patient) notFound();
  const lista = await revisiones(user, patient.id);
  const k = lista.findIndex((r) => r.id === exam);
  if (k < 0) notFound();
  const actual = lista[k];
  const cerrada = !!actual.cerrada;
  const profile = await getClinicalProfile(user, patient.id);
  const fecha = (d: Date) => formatDate(dateKey(d));
  const todos = await medicos(user);
  const atendido = cerrada ? firmado(todos, actual.medico, actual.medicoNombre, actual.medicoEspecialidad, actual.cerrada!) : null;
  const delDia = cerrada ? null : await medicoDeHoy(user, patient.id);
  const lasNotas = (await notas(user, actual.id)).map((n) => ({ id: n.id, body: n.body, autor: n.autor, fecha: formatDateTime(new Date(n.created_at)) }));
  const alertas = [
    ...ANTECEDENTS.filter((a) => a.alert && profile.antecedents.includes(a.key)).map((a) => a.label),
    ...(profile.allergies ? [`Alergias: ${profile.allergies}`] : []),
  ].join(" · ");

  return (
    <div className="stack">
      {!actual.intacta && <p className="notice error">Advertencia: esta revisión fue alterada fuera de la aplicación.</p>}
      <PerioEditor
        key={`${actual.id}-${cerrada}`}
        patientId={patient.id}
        examId={actual.id}
        inicial={{ datos: actual.datos, version: actual.version }}
        cerrada={cerrada}
        prefs={await preferencias(user)}
        anteriores={lista.slice(k + 1).filter((r) => r.cerrada).map((r) => ({ id: r.id, fecha: fecha(r.cerrada!), datos: r.datos }))}
        ficha={{
          paciente: patient.full_name,
          consultorio: user.clinicName,
          fecha: fecha(actual.cerrada ?? actual.creada),
          estado: cerrada ? `Firmada por ${actual.firmante} · ${formatDateTime(actual.cerrada!)}${atendido ? ` · Atendido por ${atendido}` : ""}` : `Borrador sin firmar · abierto por ${actual.autor}`,
          alertas,
        }}
        notas={lasNotas}
        medicos={cerrada || user.doctorId ? [] : elegibles(todos, delDia)}
        medico={delDia}
      />
      {cerrada && (
        <section className="card stack no-print">
          <p className="muted small">Firmada por {actual.firmante} el {formatDateTime(actual.cerrada!)}.{atendido ? ` Atendido por ${atendido}.` : ""} No se modifica: las correcciones van como notas.</p>
          {lasNotas.map((n) => (
            <p key={n.id} className="addendum"><span className="muted">Nota aclaratoria · {n.fecha} · {n.autor}</span><br />{n.body}</p>
          ))}
          <details>
            <summary>Agregar nota aclaratoria</summary>
            <ActionForm action={notaPerioAction.bind(null, patient.id, actual.id)} submit="Guardar nota" resetOnOk>
              <textarea name="body" rows={3} required aria-label="Nota aclaratoria" />
            </ActionForm>
          </details>
        </section>
      )}
    </div>
  );
}
