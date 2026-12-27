import Link from "next/link";
import Avatar from "@/components/Avatar";
import { balanceOf, chargesWhere } from "@/lib/billing";
import { ANTECEDENTS } from "@/lib/catalog";
import type { User } from "@/lib/core";
import { formatUsd } from "@/lib/money";
import { esClinico, veMontos } from "@/lib/permisos";
import { formatPhone, getClinicalProfile, Patient } from "@/lib/patients";
import { ageOn } from "@/lib/time";

export default async function PatientHeader({ user, patient, tab }: { user: User; patient: Patient; tab: string }) {
  const dentist = esClinico(user);
  const montos = veMontos(user);
  const profile = dentist ? await getClinicalProfile(user, patient.id) : null;
  const alerts = profile
    ? [
        ...ANTECEDENTS.filter((a) => a.alert && profile.antecedents.includes(a.key)).map((a) => a.label),
        ...(profile.allergies ? [`Alergias: ${profile.allergies}`] : []),
      ]
    : [];
  const base = `/pacientes/${patient.id}`;
  const debt = montos ? (await chargesWhere(user, "c.patient_id = $2", [patient.id])).reduce((sum, c) => sum + balanceOf(c), 0) : 0;
  const tabs = dentist
    ? [["", "Historia"], ["/odontograma", "Odontograma"], ["/periodontograma", "Periodontograma"], ["/archivos", "Archivos"], ["/consentimientos", "Firmas"]]
    : [["", "Resumen"]];

  return (
    <header className="stack">
      <div className="person">
        <Avatar name={patient.full_name} large />
        <div>
          <h1>{patient.full_name}</h1>
          <p className="muted small">
            {[
              patient.id_number && `${patient.id_type}-${patient.id_number}`,
              patient.birth_date && `${ageOn(patient.birth_date)} años`,
              formatPhone(patient.phone),
              patient.guardian_name && `Representante: ${patient.guardian_name}`,
            ].filter(Boolean).join(" · ") || "Sin datos de contacto"}
          </p>
        </div>
      </div>
      <div className="actions">
        {montos && <Link className="button" href={`/caja/cobrar?paciente=${patient.id}`}>Cobrar</Link>}
        {montos && <Link className="button" href={`/caja?paciente=${patient.id}`}>Ver cobros</Link>}
        {montos && <Link className="button" href={`${base}/presupuestos`}>Presupuestos</Link>}
        <Link className="button" href={`${base}/editar`}>Editar datos</Link>
      </div>
      {patient.provisional && <p className="notice warn">Ficha provisional: complete los datos cuando el paciente llegue.</p>}
      {alerts.length > 0 && <p className="notice error"><strong>Atención:</strong> {alerts.join(" · ")}</p>}
      {debt > 0 && <p className="notice warn">Tiene {formatUsd(debt)} por pagar. <Link href={`/caja?paciente=${patient.id}`}>Ver en Caja</Link></p>}
      <nav className="tabs">
        {tabs.map(([path, label]) => (
          <Link key={label} href={`${base}${path}`} className={path === tab ? "active" : ""}>{label}</Link>
        ))}
      </nav>
    </header>
  );
}
