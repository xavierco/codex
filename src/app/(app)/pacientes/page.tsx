import Link from "next/link";
import Avatar from "@/components/Avatar";
import Icon from "@/components/Icon";
import { formatPhone, searchPatients } from "@/lib/patients";
import { requirePermiso } from "@/lib/guardas";

export default async function PatientsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requirePermiso("/pacientes");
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
      {patients.length > 0 && (
        <div className="patient-head" aria-hidden="true">
          <span />
          <span>Paciente</span>
          <span>Cédula</span>
          <span>Teléfono</span>
          <span />
        </div>
      )}
      {patients.map((p) => (
        <Link key={p.id} className="card split patient-row" href={`/pacientes/${p.id}`}>
          <Avatar name={p.full_name} />
          <span className="grow">
            <strong>{p.full_name}</strong><br />
            <span className="muted small joined">
              {[p.id_number && `${p.id_type}-${p.id_number}`, formatPhone(p.phone), p.provisional && "ficha provisional"].filter(Boolean).join(" · ")}
            </span>
            {p.provisional && <span className="muted small prov-line">ficha provisional</span>}
          </span>
          <span className="col-id muted small">{p.id_number ? `${p.id_type}-${p.id_number}` : "—"}</span>
          <span className="col-phone muted small">{p.phone ? formatPhone(p.phone) : "—"}</span>
          <span className="chevron"><Icon name="right" /></span>
        </Link>
      ))}
    </div>
  );
}
