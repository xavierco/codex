import Link from "next/link";
import { notFound } from "next/navigation";
import { addBudgetItemAction, addStageAction, archiveBudgetAction, assignBudgetItemAction, moveStageAction, removeBudgetItemAction, updateStageAction } from "@/app/budget-actions";
import ActionForm from "@/components/ActionForm";
import PrintButton from "@/components/PrintButton";
import { listServices } from "@/lib/billing";
import { bloqueada, type BudgetItem, ESTADOS_ETAPA, resumen, transiciones } from "@/lib/budget-totals";
import { getBudget } from "@/lib/budgets";
import { requirePermiso } from "@/lib/guardas";
import { bsFromUsd, formatBs, formatRate, formatUsd } from "@/lib/money";
import { getPatient } from "@/lib/patients";
import { tasaDelDia } from "@/lib/rates";
import { dateKey } from "@/lib/time";

export default async function BudgetPage({ params }: { params: Promise<{ id: string; plan: string }> }) {
  const user = await requirePermiso("/pacientes/[id]/presupuestos/[plan]");
  const { id, plan } = await params;
  const patient = await getPatient(user, id);
  const budget = await getBudget(user, plan);
  if (!patient || !budget || budget.patient_id !== patient.id || budget.archived) notFound();
  const r = resumen(budget);
  const services = await listServices(user);
  const tasa = (await tasaDelDia(user, dateKey())).valor;
  const enBs = (cents: number) => (tasa ? ` · ${formatBs(bsFromUsd(cents, tasa))}` : "");
  const stages = budget.stages;
  const abiertas = stages.filter((s) => !bloqueada(s));
  const cerradas = new Set(stages.filter(bloqueada).map((s) => s.id));

  const row = (item: BudgetItem) => (
    <div key={item.id} className="stack">
      <p className="line"><span>{item.name}</span><span>{formatUsd(item.usd_cents)}</span></p>
      {!(item.stage_id && cerradas.has(item.stage_id)) && <details className="no-print">
        <summary className="muted small">{stages.length ? "Mover o quitar" : "Quitar"}</summary>
        {stages.length > 0 && (
          <ActionForm action={assignBudgetItemAction.bind(null, patient.id, budget.id, item.id)} submit="Mover" buttonClass="button">
            <label>Etapa
              <select name="stage_id" defaultValue={item.stage_id ?? ""}>
                <option value="">Sin etapa</option>
                {abiertas.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
          </ActionForm>
        )}
        <ActionForm action={removeBudgetItemAction.bind(null, patient.id, budget.id, item.id)} submit="Quitar tratamiento" buttonClass="button ghost" />
      </details>}
    </div>
  );

  return (
    <div className="stack">
      <div className="split">
        <h1>{budget.title}</h1>
        <PrintButton />
      </div>
      <p><Link href={`/pacientes/${patient.id}/presupuestos`}><strong>{patient.full_name}</strong></Link> <span className="muted">· presupuesto, no es factura</span></p>

      <section className="card stack">
        <p className="total">Total: {formatUsd(r.total)}{enBs(r.total)}</p>
        {tasa
          ? <p className="muted small">Bs. a la tasa BCV de hoy ({formatRate(tasa)}); cambia con la tasa.</p>
          : <p className="muted small">Sin tasa BCV de hoy: se muestra solo en USD.</p>}
        {r.activas > 0 && (
          <>
            <progress max={r.activas} value={r.completadas} aria-label="Avance de etapas" style={{ width: "100%" }} />
            <p className="muted small">{r.completadas} de {r.activas} etapas completadas</p>
          </>
        )}
      </section>

      {r.etapas.map((s, i) => (
        <section key={s.id} className={s.status === "cancelada" ? "card stack voided" : "card stack"}>
          <div className="split">
            <h2>{s.name}</h2>
            <span className="badge">{ESTADOS_ETAPA.find((e) => e.key === s.status)?.label}</span>
          </div>
          {s.items.length === 0 && <p className="muted">Sin tratamientos.</p>}
          {s.items.map(row)}
          <p className="line"><strong>Subtotal</strong><strong>{formatUsd(s.subtotal)}{enBs(s.subtotal)}</strong></p>
          <div className="no-print stack">
            <ActionForm key={s.status} action={updateStageAction.bind(null, patient.id, budget.id, s.id)} submit="Cambiar estado" buttonClass="button" className="row">
              <label>Estado
                <select name="status" defaultValue={s.status}>
                  {ESTADOS_ETAPA.filter((e) => transiciones(s).includes(e.key)).map((e) => <option key={e.key} value={e.key}>{e.label}</option>)}
                </select>
              </label>
            </ActionForm>
            <details>
              <summary className="muted small">{bloqueada(s) ? "Ordenar etapa" : "Editar etapa"}</summary>
              {!bloqueada(s) && (
                <ActionForm action={updateStageAction.bind(null, patient.id, budget.id, s.id)} submit="Guardar nombre" buttonClass="button">
                  <label>Nombre <input name="name" defaultValue={s.name} maxLength={60} required /></label>
                </ActionForm>
              )}
              <div className="actions">
                {i > 0 && <ActionForm action={moveStageAction.bind(null, patient.id, budget.id, s.id, -1)} submit="Subir" buttonClass="button ghost" />}
                {i < r.etapas.length - 1 && <ActionForm action={moveStageAction.bind(null, patient.id, budget.id, s.id, 1)} submit="Bajar" buttonClass="button ghost" />}
              </div>
            </details>
          </div>
        </section>
      ))}

      {r.sinEtapa.length > 0 && (
        <section className="card stack">
          {stages.length > 0 && <h2>Sin etapa</h2>}
          {r.sinEtapa.map(row)}
        </section>
      )}

      <section className="card stack no-print">
        <h2>Agregar tratamiento</h2>
        <ActionForm action={addBudgetItemAction.bind(null, patient.id, budget.id)} submit="Agregar" resetOnOk>
          <div className="row">
            <label>Tratamiento <input name="name" list="lista-precios" required maxLength={160} autoComplete="off" /></label>
            <label className="narrow">USD <input name="usd" inputMode="decimal" autoComplete="off" placeholder="De la lista" /></label>
          </div>
          <datalist id="lista-precios">
            {services.map((s) => <option key={s.id} value={s.name}>{formatUsd(s.price_usd_cents)}</option>)}
          </datalist>
          {stages.length > 0 && (
            <label>Etapa
              <select name="stage_id" defaultValue={abiertas.at(-1)?.id ?? ""}>
                <option value="">Sin etapa</option>
                {abiertas.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
          )}
        </ActionForm>
        <details>
          <summary>Agregar etapa</summary>
          <ActionForm action={addStageAction.bind(null, patient.id, budget.id)} submit="Crear etapa" resetOnOk>
            <label>Nombre (opcional) <input name="name" maxLength={60} placeholder={`Etapa ${stages.length + 1}`} autoComplete="off" /></label>
          </ActionForm>
        </details>
      </section>

      <details className="no-print">
        <summary className="muted small">Archivar presupuesto</summary>
        <ActionForm action={archiveBudgetAction.bind(null, patient.id, budget.id)} submit="Archivar" buttonClass="button danger" confirm="El presupuesto deja de mostrarse. ¿Continuar?" />
      </details>
    </div>
  );
}
