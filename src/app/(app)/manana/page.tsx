import Link from "next/link";
import { statusAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import AutoRefresh from "@/components/AutoRefresh";
import Reminder from "@/components/Reminder";
import { balanceOf, chargesWhere } from "@/lib/billing";
import { MISSED_CALLS } from "@/lib/features";
import { openCalls } from "@/lib/followup";
import { formatUsd } from "@/lib/money";
import { paperworkAlerts } from "@/lib/paperwork";
import { formatPhone } from "@/lib/patients";
import { contactOf, dayVisits, dueReminders, lateVisits, messageData, missedVisits, nextBusyDay, Visit } from "@/lib/reminders";
import { freeSlots } from "@/lib/schedule";
import { requireUser } from "@/lib/session";
import { addDays, dateKey, formatDay, formatTime, isDateKey } from "@/lib/time";

export default async function MorningPage({ searchParams }: { searchParams: Promise<{ dia?: string }> }) {
  const user = await requireUser();
  const { dia } = await searchParams;
  const now = new Date();
  const today = dateKey(now);
  const day = dia && isDateKey(dia) ? dia : await nextBusyDay(user, now);
  const visits = await dayVisits(user, day);
  const due = await dueReminders(user, now);
  const late = await lateVisits(user, now);
  const missed = await missedVisits(user, now);
  const offers = missed.length ? (await freeSlots(user, 45, 3, now)).map((s) => s.start) : [];
  const calls = MISSED_CALLS ? (await openCalls(user)).length : 0;
  const alerts = user.role === "odontologo" ? await paperworkAlerts(user) : [];

  const charges = await chargesWhere(user, "c.patient_id = any($2)", [visits.map((v) => v.patient_id)]);
  const debtOf = (patientId: string) => charges.filter((c) => c.patient_id === patientId).reduce((sum, c) => sum + balanceOf(c), 0);

  const call = (visit: Visit) => {
    const { phone } = contactOf(visit);
    return phone && <a className="button" href={`tel:${phone}`}>Llamar {formatPhone(phone)}</a>;
  };
  const status = (visit: Visit, next: "Confirmada" | "En camino" | "En sala" | "Cancelada" | "No asistió", label: string, confirm?: string) => (
    <ActionForm action={statusAction.bind(null, visit.id, next)} submit={label} className="inline" buttonClass={next === "Cancelada" ? "button danger" : "button"} confirm={confirm} />
  );
  const header = (visit: Visit) => (
    <div className="split">
      <div>
        <p className="time">{formatTime(visit.starts_at)}</p>
        <p><Link href={`/pacientes/${visit.patient_id}`}><strong>{visit.patient_name}</strong></Link></p>
      </div>
      <span className="badge">{visit.status}</span>
    </div>
  );
  const cardClass = (visit: Visit) => `card status-${visit.status.replace(/\s/g, "-").toLowerCase()}`;

  const confirmed = visits.filter((v) => v.status !== "Pendiente").length;
  const title = day === addDays(today, 1) ? "Tu mañana" : day === today ? "Tu día" : "Tu próximo día";

  return (
    <div className="stack">
      <AutoRefresh />
      <div>
        <h1>{title}</h1>
        <p className="muted">{formatDay(day)}</p>
      </div>
      <div className="actions">
        <Link className="button" href={`/manana?dia=${addDays(day, -1)}`}>← Anterior</Link>
        {dia && <Link className="button" href="/manana">Próximo</Link>}
        <Link className="button" href={`/manana?dia=${addDays(day, 1)}`}>Siguiente →</Link>
      </div>

      {due.length > 0 && (
        <section className="stack list-grid">
          <h2>Por enviar ahora ({due.length})</h2>
          {await Promise.all(
            due.map(async ({ visit, kind }) => (
              <article className={cardClass(visit)} key={`${visit.id}-${kind}`}>
                {header(visit)}
                <p className="muted small">{dateKey(visit.starts_at) === today ? "Hoy" : formatDay(dateKey(visit.starts_at))} · recordatorio de {kind === "2h" ? "2 horas" : "un día antes"}</p>
                <div className="actions">
                  <Reminder visit={visit} kind={kind} data={await messageData(user, visit)} label="Enviar por WhatsApp" primary />
                  {call(visit)}
                </div>
              </article>
            )),
          )}
        </section>
      )}

      {late.length > 0 && (
        <section className="stack list-grid">
          <h2>¿Llegaron?</h2>
          {late.map((visit) => (
            <article className={cardClass(visit)} key={visit.id}>
              {header(visit)}
              <div className="actions">
                {status(visit, "En sala", "Llegó")}
                {status(visit, "No asistió", "No asistió")}
                {call(visit)}
              </div>
            </article>
          ))}
        </section>
      )}

      <section className="stack list-grid">
        <h2>{visits.length} {visits.length === 1 ? "cita" : "citas"}{visits.length ? ` · ${confirmed} confirmadas` : ""}</h2>
        {visits.length === 0 && <p className="empty">No hay citas este día.</p>}
        {await Promise.all(
          visits.map(async (visit) => (
            <article className={cardClass(visit)} key={visit.id}>
              {header(visit)}
              <p className="muted small">
                {visit.reason || "Sin motivo"}
                {debtOf(visit.patient_id) > 0 ? ` · debe ${formatUsd(debtOf(visit.patient_id))}` : ""}
              </p>
              {visit.starts_at > now && (visit.status === "Pendiente" || visit.status === "Confirmada") && (
                <div className="actions">
                  <Reminder visit={visit} kind={visit.starts_at.getTime() - now.getTime() <= 2 * 3_600_000 ? "2h" : "24h"} data={await messageData(user, visit)} label="Recordar por WhatsApp" />
                  {visit.status === "Pendiente" && status(visit, "Confirmada", "Confirmó")}
                  {status(visit, "En camino", "En camino")}
                  {status(visit, "Cancelada", "No viene", `¿Cancelar la cita de ${visit.patient_name}?`)}
                  {visit.status === "Pendiente" && call(visit)}
                  <Link className="button ghost" href={`/citas/${visit.id}`}>Reprogramar</Link>
                </div>
              )}
            </article>
          )),
        )}
      </section>

      {missed.length > 0 && (
        <section className="stack list-grid">
          <h2>Sin nueva cita</h2>
          {await Promise.all(
            missed.map(async (visit) => (
              <article className={cardClass(visit)} key={visit.id}>
                {header(visit)}
                <p className="muted small">{formatDay(dateKey(visit.starts_at))}</p>
                <div className="actions">
                  <Reminder visit={visit} kind="reprogramar" data={{ ...(await messageData(user, visit)), slots: offers }} label="Ofrecer horarios" />
                  <Link className="button" href={`/citas/${visit.id}`}>Reprogramar</Link>
                  {call(visit)}
                </div>
              </article>
            )),
          )}
        </section>
      )}

      {calls > 0 && (
        <p className="notice warn">{calls} {calls === 1 ? "llamada" : "llamadas"} por devolver. <Link href="/seguimiento">Ver</Link></p>
      )}

      {alerts.length > 0 && (
        <p className="notice warn"><strong>Papeleo:</strong> {alerts.join(" ")} <Link href="/papeleo">Ver</Link></p>
      )}
    </div>
  );
}
