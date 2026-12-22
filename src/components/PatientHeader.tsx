import Link from "next/link";
import { ANTECEDENTS } from "@/lib/catalog";
import type { User } from "@/lib/core";
import { formatPhone, getClinicalProfile, Patient } from "@/lib/patients";
import { ageOn } from "@/lib/time";

export default async function PatientHeader({ user, patient, tab }: { user: User; patient: Patient; tab: string }) {
  const dentist = user.role === "odontologo";
  const profile = dentist ? await getClinicalProfile(user, patient.id) : null;
  const alerts = profile
    ? [
        ...ANTECEDENTS.filter((a) => a.alert && profile.antecedents.includes(a.key)).map((a) => a.label),
        ...(profile.allergies ? [`Alergias: ${profile.allergies}`] : []),
      ]
    : [];
  const base = `/pacientes/${patient.id}`;
  const tabs = dentist
    ? [["", "Historia"], ["/odontograma", "Odontograma"], ["/archivos", "Archivos"], ["/consentimientos", "Firmas"]]
    : [["", "Resumen"]];

  return (
    <header className="stack">
      <div className="split">
        <h1>{patient.full_name}</h1>
        <Link className="button" href={`${base}/editar`}>Editar datos</Link>
      </div>
      <p className="muted">
        {[
          patient.id_number && `${patient.id_type}-${patient.id_number}`,
          patient.birth_date && `${ageOn(patient.birth_date)} años`,
          formatPhone(patient.phone),
          patient.guardian_name && `Representante: ${patient.guardian_name}`,
        ].filter(Boolean).join(" · ") || "Sin datos de contacto"}
      </p>
      {patient.provisional && <p className="notice warn">Ficha provisional: complete los datos cuando el paciente llegue.</p>}
      {alerts.length > 0 && <p className="notice error"><strong>Atención:</strong> {alerts.join(" · ")}</p>}
      <nav className="tabs">
        {tabs.map(([path, label]) => (
          <Link key={label} href={`${base}${path}`} className={path === tab ? "active" : ""}>{label}</Link>
        ))}
      </nav>
    </header>
  );
}
