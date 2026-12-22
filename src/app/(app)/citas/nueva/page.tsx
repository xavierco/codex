import Link from "next/link";
import { createAppointmentAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import SlotFields from "@/components/SlotFields";
import { getCall } from "@/lib/followup";
import { formatPhone, getPatient, searchPatients } from "@/lib/patients";
import { requireUser } from "@/lib/session";
import { dateKey, isDateKey } from "@/lib/time";

export default async function NewAppointmentPage({ searchParams }: { searchParams: Promise<{ paciente?: string; dia?: string; q?: string; llamada?: string }> }) {
  const user = await requireUser();
  const { paciente, dia, q = "", llamada } = await searchParams;
  // Desde «Llamadas por devolver»: se rellenan sus datos sin ponerlos en la dirección.
  const call = llamada ? await getCall(user, llamada) : null;
  const day = dia && isDateKey(dia) ? dia : dateKey();
  const patient = paciente ? await getPatient(user, paciente) : null;
  const matches = !patient && q ? await searchPatients(user, q) : [];

  if (patient) {
    return (
      <div className="stack">
        <h1>Nueva cita</h1>
        <p><strong>{patient.full_name}</strong> · <Link href={`/citas/nueva?dia=${day}`}>cambiar paciente</Link></p>
        <ActionForm action={createAppointmentAction} submit="Agendar">
          <input type="hidden" name="patient_id" value={patient.id} />
          <SlotFields date={day} />
        </ActionForm>
      </div>
    );
  }

  return (
    <div className="stack">
      <h1>Nueva cita</h1>
      <section className="stack">
        <h2>Paciente registrado</h2>
        <form className="row" action="/citas/nueva">
          <input type="hidden" name="dia" value={day} />
          <input name="q" defaultValue={q} placeholder="Nombre, cédula o teléfono" aria-label="Buscar paciente" />
          <button className="button narrow">Buscar</button>
        </form>
        {q && matches.length === 0 && <p className="muted">No hay coincidencias. Regístrelo abajo.</p>}
        {matches.map((p) => (
          <Link key={p.id} className="card" href={`/citas/nueva?paciente=${p.id}&dia=${day}`}>
            <strong>{p.full_name}</strong>
            <span className="muted">{[p.id_number && `${p.id_type}-${p.id_number}`, formatPhone(p.phone)].filter(Boolean).join(" · ")}</span>
          </Link>
        ))}
      </section>
      <section className="stack">
        <h2>Paciente nuevo</h2>
        <ActionForm action={createAppointmentAction} submit="Agendar">
          <label>Nombre y apellido <input name="full_name" defaultValue={call?.name} required autoComplete="off" /></label>
          <label>Teléfono <input name="phone" type="tel" placeholder="0414-1234567" defaultValue={formatPhone(call?.phone ?? null)} /></label>
          <label className="check"><input type="checkbox" name="whatsapp_opt_in" /> Acepta recibir mensajes por WhatsApp sobre sus citas</label>
          <SlotFields date={day} />
        </ActionForm>
      </section>
    </div>
  );
}
