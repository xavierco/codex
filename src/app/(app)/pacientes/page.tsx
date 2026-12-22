import Link from "next/link";
import { formatPhone, searchPatients } from "@/lib/patients";
import { requireUser } from "@/lib/session";

export default async function PatientsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requireUser();
  const { q = "" } = await searchParams;
  const patients = await searchPatients(user, q);
  return (
    <div className="stack">
      <div className="split">
        <h1>Pacientes</h1>
        <Link className="button primary" href="/pacientes/nuevo">Nuevo paciente</Link>
      </div>
      <form className="row" action="/pacientes">
        <input name="q" defaultValue={q} placeholder="Nombre, cédula o teléfono" aria-label="Buscar paciente" />
        <button className="button narrow">Buscar</button>
      </form>
      {patients.length === 0 && <p className="empty">{q ? "No hay coincidencias." : "Todavía no hay pacientes."}</p>}
      {patients.map((p) => (
        <Link key={p.id} className="card" href={`/pacientes/${p.id}`}>
          <strong>{p.full_name}</strong>
          <span className="muted">
            {[p.id_number && `${p.id_type}-${p.id_number}`, formatPhone(p.phone), p.provisional && "ficha provisional"].filter(Boolean).join(" · ")}
          </span>
        </Link>
      ))}
    </div>
  );
}
