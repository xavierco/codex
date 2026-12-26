import Link from "next/link";
import { createChargeAction } from "@/app/money-actions";
import ChargeForm from "@/components/ChargeForm";
import { activeBranches } from "@/lib/branches";
import { listServices } from "@/lib/billing";
import { elegibles, medicoDeHoy, medicos } from "@/lib/doctors";
import { formatPhone, getPatient, searchPatients } from "@/lib/patients";
import { tasaDelDia } from "@/lib/rates";
import { requirePermiso } from "@/lib/guardas";
import { ageOn, dateKey } from "@/lib/time";

export default async function NewChargePage({ searchParams }: { searchParams: Promise<{ paciente?: string; q?: string }> }) {
  const user = await requirePermiso("/caja/cobrar");
  const { paciente, q = "" } = await searchParams;
  const patient = paciente ? await getPatient(user, paciente) : null;

  if (!patient) {
    const matches = await searchPatients(user, q);
    return (
      <div className="stack">
        <h1>Nuevo cobro</h1>
        <form className="row" action="/caja/cobrar">
          <input name="q" defaultValue={q} placeholder="Nombre, cédula o teléfono" aria-label="Buscar paciente" />
          <button className="button narrow">Buscar</button>
        </form>
        {matches.length === 0 && <p className="empty">No hay coincidencias. <Link href="/pacientes/nuevo">Registrar paciente</Link></p>}
        {matches.slice(0, 15).map((p) => (
          <Link key={p.id} className="card" href={`/caja/cobrar?paciente=${p.id}`}>
            <strong>{p.full_name}</strong>
            <span className="muted">{[p.id_number && `${p.id_type}-${p.id_number}`, formatPhone(p.phone)].filter(Boolean).join(" · ")}</span>
          </Link>
        ))}
      </div>
    );
  }

  const today = dateKey();
  const delDia = (await medicoDeHoy(user, patient.id)) ?? user.doctorId ?? null;
  const tasa = await tasaDelDia(user, today);
  // A un menor se le factura al representante.
  const minor = !!patient.birth_date && ageOn(patient.birth_date) < 18 && !!patient.guardian_name;
  return (
    <div className="stack">
      <h1>Nuevo cobro</h1>
      <p><strong>{patient.full_name}</strong> · <Link href="/caja/cobrar">cambiar paciente</Link></p>
      <ChargeForm
        medicos={elegibles(await medicos(user), delDia)}
        medico={delDia}
        sedes={(await activeBranches(user)).map((b) => ({ id: b.id, name: b.name }))}
        action={createChargeAction}
        patientId={patient.id}
        today={today}
        tasa={tasa}
        services={await listServices(user)}
        bill={{
          name: minor ? patient.guardian_name! : patient.full_name,
          id: !minor && patient.id_number ? `${patient.id_type}-${patient.id_number}` : "",
          address: patient.address ?? "",
        }}
      />
    </div>
  );
}
