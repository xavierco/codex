import Link from "next/link";
import AppointmentCard from "@/components/AppointmentCard";
import AutoRefresh from "@/components/AutoRefresh";
import Reminder from "@/components/Reminder";
import { balanceOf, chargesWhere } from "@/lib/billing";
import { cruces } from "@/lib/appointments";
import { atendio, medicos } from "@/lib/doctors";
import { MISSED_CALLS } from "@/lib/features";
import { openCalls } from "@/lib/followup";
import { formatUsd } from "@/lib/money";
import { paperworkAlerts } from "@/lib/paperwork";
import { esAdmin, veMontos } from "@/lib/permisos";
import { formatPhone } from "@/lib/patients";
import { contactOf, dayVisits, dueReminders, lateVisits, messageData, missedVisits, nextBusyDay, Visit } from "@/lib/reminders";
import { freeSlots } from "@/lib/schedule";
import { requirePermiso } from "@/lib/guardas";
import { addDays, dateKey, formatDay, formatTime, isDateKey } from "@/lib/time";
import Llamar, { CopiarNumero } from "@/components/Llamar";
import Icon from "@/components/Icon";

export default async function MorningPage({ searchParams }: { searchParams: Promise<{ dia?: string }> }) {
  const user = await requirePermiso("/manana");
  const { dia } = await searchParams;
  const now = new Date();
  const today = dateKey(now);
  const day = dia && isDateKey(dia) ? dia : await nextBusyDay(user, now);
  const visits = await dayVisits(user, day);
  const todos = await medicos(user);
  const cruzadas = cruces(visits);
  const due = await dueReminders(user, now);
  const late = await lateVisits(user, now);
  const missed = await missedVisits(user, now);
  const offers = missed.length ? (await freeSlots(user, 45, 3, now)).map((s) => s.start) : [];
  const calls = MISSED_CALLS ? (await openCalls(user)).length : 0;
  const alerts = esAdmin(user) ? await paperworkAlerts(user) : [];

  const charges = veMontos(user) ? await chargesWhere(user, "c.patient_id = any($2)", [visits.map((v) => v.patient_id)]) : [];
  const debtOf = (patientId: string) => charges.filter((c) => c.patient_id === patientId).reduce((sum, c) => sum + balanceOf(c), 0);

  const call = (visit: Visit) => {
    const { phone } = contactOf(visit);
    return phone && (
      <>
        <Llamar phone={phone} className="button solo-tactil" label={`Llamar ${formatPhone(phone)}`} copiar={false}><Icon name="phone" size={18} /> Llamar</Llamar>
        <span className="muted small solo-raton">{formatPhone(phone)}</span>
        <CopiarNumero phone={phone} />
      </>
    );
  };
  const header = (visit: Visit) => (
    <div className="split">
      <div>
        <p className="time">{formatTime(visit.starts_at)}</p>
        <p><Link href={`/pacientes/${visit.patient_id}`}><strong>{visit.patient_name}</strong></Link></p>
        {atendio(todos, visit.doctor_id) && <p className="muted small">Médico: {atendio(todos, visit.doctor_id)}</p>}
        {cruzadas.has(visit.id) && <p className="notice warn small">Este paciente tiene otra cita que se cruza, a las {formatTime(cruzadas.get(visit.id)!.starts_at)}.</p>}
      </div>
      <span className="badge">{visit.status}</span>
    </div>
  );
  const cardClass = (visit: Visit) => `card status-${visit.status.replace(/\s/g, "-").toLowerCase()}`;
  /** La misma tarjeta que en la Agenda. */
  const tarjeta = async (visit: Visit) => (
    <AppointmentCard
      key={visit.id}
      appointment={{ ...visit, phone: contactOf(visit).phone }}
      role={user.role}
      started={visit.starts_at <= now}
      medico={atendio(todos, visit.doctor_id) ? todos.find((m) => m.id === (visit.doctor_id ?? "")) : undefined}
      cruce={cruzadas.get(visit.id)}
      nota={debtOf(visit.patient_id) > 0 ? `debe ${formatUsd(debtOf(visit.patient_id))}` : undefined}
      recordar={{ visit, data: await messageData(user, visit) }}
    />
  );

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
                  <Reminder visit={visit} kind={kind} data={await messageData(user, visit)} label="Enviar recordatorio" primary />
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
          {await Promise.all(late.map(tarjeta))}
        </section>
      )}

      <section className="stack list-grid">
        <h2>{visits.length} {visits.length === 1 ? "cita" : "citas"}{visits.length ? ` · ${confirmed} confirmadas` : ""}</h2>
        {visits.length === 0 && <p className="empty">No hay citas este día.</p>}
        {await Promise.all(visits.map(tarjeta))}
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
                  <Link className="button" href={`/citas/${visit.id}`}>Reprogramar cita</Link>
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
