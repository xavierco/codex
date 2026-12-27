import Link from "next/link";
import { notFound } from "next/navigation";
import { createBudgetAction } from "@/app/budget-actions";
import ActionForm from "@/components/ActionForm";
import PatientHeader from "@/components/PatientHeader";
import { resumen } from "@/lib/budget-totals";
import { listBudgets } from "@/lib/budgets";
import { requirePermiso } from "@/lib/guardas";
import { formatUsd } from "@/lib/money";
import { getPatient } from "@/lib/patients";
import { dateKey, formatDate } from "@/lib/time";

export default async function BudgetsPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePermiso("/pacientes/[id]/presupuestos");
  const patient = await getPatient(user, (await params).id);
  if (!patient) notFound();
  const budgets = await listBudgets(user, patient.id);

  return (
    <div className="stack">
      <PatientHeader user={user} patient={patient} tab="-" />
      <h2>Presupuestos</h2>
      {budgets.length === 0 && <p className="empty">Sin presupuestos.</p>}
      {budgets.map((b) => {
        const r = resumen(b);
        return (
          <Link key={b.id} className="card" href={`/pacientes/${patient.id}/presupuestos/${b.id}`}>
            <strong>{b.title}</strong>
            <span className="muted">
              {formatDate(dateKey(new Date(b.created_at)))} · {formatUsd(r.total)}
              {r.activas > 0 ? ` · ${r.completadas} de ${r.activas} etapas completadas` : ""}
            </span>
          </Link>
        );
      })}
      <section className="card stack">
        <h2>Nuevo presupuesto</h2>
        <ActionForm action={createBudgetAction.bind(null, patient.id)} submit="Crear presupuesto">
          <label>Nombre <input name="title" maxLength={80} placeholder="Plan de tratamiento" autoComplete="off" /></label>
        </ActionForm>
      </section>
    </div>
  );
}
