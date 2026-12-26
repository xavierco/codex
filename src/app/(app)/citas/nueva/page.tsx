import Link from "next/link";
import { createAppointmentAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import SlotFields from "@/components/SlotFields";
import { listBranches } from "@/lib/branches";
import { elegibles, medicos } from "@/lib/doctors";
import { getCall } from "@/lib/followup";
import { formatPhone, getPatient, searchPatients } from "@/lib/patients";
import { referralById } from "@/lib/referrals";
import { requirePermiso } from "@/lib/guardas";
import { dateKey, isDateKey } from "@/lib/time";

export default async function NewAppointmentPage({ searchParams }: { searchParams: Promise<{ paciente?: string; dia?: string; q?: string; llamada?: string; remision?: string }> }) {
  const user = await requirePermiso("/citas/nueva");
  const { paciente, dia, q = "", llamada, remision } = await searchParams;
  // Desde «Llamadas por devolver»: se rellenan sus datos sin ponerlos en la dirección.
  const call = llamada ? await getCall(user, llamada) : null;
  const day = dia && isDateKey(dia) ? dia : dateKey();
  const patient = paciente ? await getPatient(user, paciente) : null;
  const matches = !patient && q ? await searchPatients(user, q) : [];
  const equipo = await medicos(user);
  const sedes = await listBranches(user);
  // Desde una remisión pendiente: ya van el médico y el motivo.
  const referral = remision && patient ? await referralById(user, remision) : null;
  const pendiente = referral?.status === "pendiente" && referral.patient_id === patient?.id ? referral : null;

  if (patient) {
    return (
      <div className="stack">
        <h1>Nueva cita</h1>
        <p><strong>{patient.full_name}</strong> · <Link href={`/citas/nueva?dia=${day}`}>cambiar paciente</Link></p>
        <ActionForm action={createAppointmentAction} submit="Agendar">
          <input type="hidden" name="patient_id" value={patient.id} />
          {pendiente && <input type="hidden" name="referral_id" value={pendiente.id} />}
          <SlotFields sedes={sedes} date={day} medicos={elegibles(equipo, pendiente?.to_doctor_id ?? null)} medico={pendiente ? pendiente.to_doctor_id : user.doctorId} reason={pendiente?.reason} />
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
          <SlotFields sedes={sedes} date={day} medicos={elegibles(equipo)} medico={user.doctorId} />
        </ActionForm>
      </section>
    </div>
  );
}
