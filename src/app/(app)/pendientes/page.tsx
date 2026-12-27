import Link from "next/link";
import { verificarPagoAction } from "@/app/money-actions";
import ActionForm from "@/components/ActionForm";
import Llamar from "@/components/Llamar";
import { requirePermiso } from "@/lib/guardas";
import { shortName, whatsappLink, whatsappNumber } from "@/lib/messages";
import { formatMoney, methodOf } from "@/lib/money";
import { citasRecuperables, DIAS_RECUPERABLES, etapasSinCita, pagosPorVerificar, verificadosRecientes } from "@/lib/pendientes";
import { puede } from "@/lib/permisos";
import { formatDate, formatDateTime } from "@/lib/time";

const TOPE = 30;

function Contacto({ c, clinica }: { c: { patient_name: string; phone: string | null; whatsapp_opt_in: boolean | null; baja: boolean }; clinica: string }) {
  const numero = c.whatsapp_opt_in === false || c.baja ? null : whatsappNumber(c.phone);
  if (numero) {
    const texto = `Hola ${shortName(c.patient_name)}, le escribimos de ${clinica}. ¿Le gustaría agendar su cita?`;
    return <a className="button" href={whatsappLink(numero, texto)} target="_blank" rel="noopener noreferrer">WhatsApp</a>;
  }
  return c.phone ? <Llamar phone={c.phone} copiar={false} className="button" label="Llamar">Llamar</Llamar> : null;
}

const Resto = ({ total }: { total: number }) => (total > TOPE ? <p className="muted small">Se muestran {TOPE} de {total}.</p> : null);

export default async function PendingPage() {
  const user = await requirePermiso("/pendientes");
  const citas = await citasRecuperables(user);
  const etapas = puede(user, "/pacientes/[id]/presupuestos") ? await etapasSinCita(user) : null;
  const verifica = puede(user, "ver:pagos-por-verificar");
  const pagos = verifica ? await pagosPorVerificar(user) : null;
  const hechos = verifica ? await verificadosRecientes(user) : [];

  return (
    <div className="stack">
      <h1>Pendientes</h1>
      <nav className="actions" aria-label="Listas">
        <a className="button chip" href="#citas">Citas recuperables · {citas.length}</a>
        {etapas && <a className="button chip" href="#etapas">Etapas sin cita · {etapas.length}</a>}
        {pagos && <a className="button chip" href="#pagos">Pagos por verificar · {pagos.length}</a>}
      </nav>

      <section className="stack" id="citas">
        <h2>Citas recuperables</h2>
        <p className="muted small">Canceladas o sin asistir en los últimos {DIAS_RECUPERABLES} días, sin otra cita agendada.</p>
        {citas.length === 0 && <p className="empty">Nada por recuperar.</p>}
        {citas.slice(0, TOPE).map((c) => (
          <article className="card" key={c.id}>
            <strong><Link href={`/pacientes/${c.patient_id}`}>{c.patient_name}</Link></strong>
            <p className="muted">{c.status} · {formatDateTime(new Date(c.starts_at))}{c.reason ? ` · ${c.reason}` : ""}</p>
            <div className="actions">
              <Link className="button primary" href={`/citas/${c.id}`}>Reagendar</Link>
              <Contacto c={c} clinica={user.clinicName} />
            </div>
          </article>
        ))}
        <Resto total={citas.length} />
      </section>

      {etapas && (
        <section className="stack" id="etapas">
          <h2>Etapas aceptadas sin cita</h2>
          {etapas.length === 0 && <p className="empty">Todas las etapas aceptadas tienen cita.</p>}
          {etapas.slice(0, TOPE).map((e) => (
            <article className="card" key={e.stage_id}>
              <strong><Link href={`/pacientes/${e.patient_id}`}>{e.patient_name}</Link></strong>
              <p className="muted">{[e.budget_title, e.stage_name].filter(Boolean).join(" · ")} · {e.status === "en_curso" ? "en curso" : "aceptada"}</p>
              <div className="actions">
                <Link className="button primary" href={`/citas/nueva?paciente=${e.patient_id}`}>Agendar</Link>
                <Link className="button" href={`/pacientes/${e.patient_id}/presupuestos/${e.budget_id}`}>Ver presupuesto</Link>
                <Contacto c={e} clinica={user.clinicName} />
              </div>
            </article>
          ))}
          <Resto total={etapas.length} />
        </section>
      )}

      {pagos && (
        <section className="stack" id="pagos">
          <h2>Pagos por verificar</h2>
          <p className="muted small">Compruebe en el banco o la plataforma que el dinero llegó y márquelo.</p>
          {pagos.length === 0 && <p className="empty">No hay pagos por verificar.</p>}
          {pagos.slice(0, TOPE).map((p) => (
            <article className="card" key={p.id}>
              <p className="line">
                <span><strong><Link href={`/caja/cobros/${p.charge_id}`}>{p.patient_name}</Link></strong></span>
                <strong>{formatMoney(p.amount_cents, p.currency)}</strong>
              </p>
              <p className="muted">{methodOf(p.method)?.label} · {formatDate(p.on_date)}{p.reference ? ` · ref. ${p.reference}` : ""}</p>
              <ActionForm action={verificarPagoAction.bind(null, p.id)} submit="Marcar como verificado" className="inline" buttonClass="button primary" />
            </article>
          ))}
          <Resto total={pagos.length} />
          {hechos.length > 0 && (
            <details className="card">
              <summary>Verificados recientemente</summary>
              {hechos.map((p) => (
                <p key={p.id} className="line">
                  <span>{p.patient_name}<br /><span className="muted small">{methodOf(p.method)?.label} · {p.by} · {formatDateTime(new Date(p.verified_at))}</span></span>
                  <strong>{formatMoney(p.amount_cents, p.currency)}</strong>
                </p>
              ))}
            </details>
          )}
        </section>
      )}
    </div>
  );
}
