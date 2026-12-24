import Link from "next/link";
import { addCallAction, markFollowUpAction, resolveCallAction, stopMessagesAction } from "@/app/followup-actions";
import ActionForm from "@/components/ActionForm";
import AutoRefresh from "@/components/AutoRefresh";
import WhatsAppButton from "@/components/WhatsAppButton";
import { sql } from "@/lib/db";
import { MISSED_CALLS } from "@/lib/features";
import { dormantPatients, MONTH_OPTIONS, openCalls, QUIET_DAYS } from "@/lib/followup";
import { callBackText, controlText, whatsappLink, whatsappNumber } from "@/lib/messages";
import { formatPhone } from "@/lib/patients";
import { requirePermiso } from "@/lib/guardas";
import { dateKey, formatDate, formatDateTime } from "@/lib/time";
import Llamar from "@/components/Llamar";

export default async function FollowUpPage({ searchParams }: { searchParams: Promise<{ meses?: string }> }) {
  const user = await requirePermiso("/seguimiento");
  const { meses } = await searchParams;
  const months = MONTH_OPTIONS.includes(Number(meses)) ? Number(meses) : MONTH_OPTIONS[0];
  const calls = MISSED_CALLS ? await openCalls(user) : [];
  const dormant = await dormantPatients(user, months);
  const [{ name: clinic }] = await sql<{ name: string }>("select name from clinics where id=$1", [user.clinicId]);

  return (
    <div className="stack">
      <AutoRefresh />
      <h1>Seguimiento</h1>

      {MISSED_CALLS && (
        <section className="stack list-grid">
          <h2>Llamadas por devolver{calls.length ? ` (${calls.length})` : ""}</h2>
          {calls.length === 0 && <p className="muted">Ninguna.</p>}
          {calls.map((c) => {
            const number = whatsappNumber(c.phone);
            const name = c.patient_name ?? c.name;
            return (
              <article className="card" key={c.id}>
                <p>
                  {c.patient_id ? <Link href={`/pacientes/${c.patient_id}`}><strong>{c.patient_name}</strong></Link> : <strong>{c.name || "Número nuevo"}</strong>}
                </p>
                <p className="muted small">{formatPhone(c.phone)} · {formatDateTime(c.created_at)}{c.note ? ` · ${c.note}` : ""}</p>
                <div className="actions">
                  <Llamar phone={c.phone}>Llamar</Llamar>
                  {number && c.whatsapp_opt_in !== false && (
                    <a className="button" href={whatsappLink(number, callBackText(clinic, name))} target="_blank" rel="noopener noreferrer">WhatsApp</a>
                  )}
                  <Link className="button" href={c.patient_id ? `/citas/nueva?paciente=${c.patient_id}` : `/citas/nueva?llamada=${c.id}`}>Dar cita</Link>
                  <ActionForm action={resolveCallAction.bind(null, c.id)} submit="Resuelta" className="inline" buttonClass="button ghost" />
                </div>
              </article>
            );
          })}
          <details className="card">
            <summary>Anotar una llamada perdida</summary>
            <ActionForm action={addCallAction} submit="Guardar" resetOnOk>
              <div className="row">
                <label>Teléfono <input name="phone" type="tel" placeholder="0414-1234567" required /></label>
                <label>Nombre (si lo sabe) <input name="name" autoComplete="off" /></label>
              </div>
              <label>Nota <input name="note" autoComplete="off" /></label>
            </ActionForm>
          </details>
        </section>
      )}

      <section className="stack list-grid">
        <h2>Sin control reciente{dormant.total ? ` (${dormant.total})` : ""}</h2>
        <div className="actions">
          {MONTH_OPTIONS.map((m) => (
            <Link key={m} className={m === months ? "button chip selected" : "button chip"} href={`/seguimiento?meses=${m}`} replace>{m} meses</Link>
          ))}
        </div>
        {dormant.total === 0 && (
          <p className="empty">{dormant.contacted.length ? "Ya invitó a todos los pendientes." : `Nadie lleva ${months} meses sin venir y sin cita.`}</p>
        )}
        {dormant.pending.map((p) => {
          const own = p.phone || !p.guardian_phone;
          const phone = own ? p.phone : p.guardian_phone;
          const number = whatsappNumber(phone);
          const text = controlText({ clinic, to: own ? p.full_name : (p.guardian_name ?? ""), about: own ? "" : p.full_name });
          return (
            <article className="card" key={p.id}>
              <p><Link href={`/pacientes/${p.id}`}><strong>{p.full_name}</strong></Link></p>
              <p className="muted small">Última visita: {formatDate(dateKey(p.last_seen))}</p>
              <div className="actions">
                {p.whatsapp_opt_in && number && (
                  <WhatsAppButton href={whatsappLink(number, text)} onSend={markFollowUpAction.bind(null, p.id)} label="Invitar a control" />
                )}
                {phone && <Llamar phone={phone}>Llamar {formatPhone(phone)}</Llamar>}
                <Link className="button" href={`/citas/nueva?paciente=${p.id}`}>Dar cita</Link>
                {p.whatsapp_opt_in && (
                  <ActionForm action={stopMessagesAction.bind(null, p.id)} submit="No escribirle más" className="inline" buttonClass="button ghost" confirm={`¿${p.full_name} pidió no recibir mensajes?`} />
                )}
              </div>
              {!p.whatsapp_opt_in && <p className="muted small">No ha aceptado WhatsApp: solo llamada.</p>}
            </article>
          );
        })}
        {dormant.total > dormant.pending.length && <p className="muted small">Se muestran {dormant.pending.length} de {dormant.total}.</p>}
        {dormant.contacted.length > 0 && (
          <details className="card">
            <summary>Invitados en los últimos {QUIET_DAYS} días ({dormant.contacted.length})</summary>
            {dormant.contacted.map((p) => (
              <p className="line" key={p.id}><Link href={`/pacientes/${p.id}`}>{p.full_name}</Link><span className="muted small">{formatDate(dateKey(p.contacted_at!))}</span></p>
            ))}
          </details>
        )}
      </section>
    </div>
  );
}
