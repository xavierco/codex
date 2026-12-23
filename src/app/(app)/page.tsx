import Link from "next/link";
import AppointmentCard from "@/components/AppointmentCard";
import ActionForm from "@/components/ActionForm";
import AutoRefresh from "@/components/AutoRefresh";
import Avatar from "@/components/Avatar";
import Icon, { IconName } from "@/components/Icon";
import WeekStrip, { weekStart } from "@/components/WeekStrip";
import { markReviewedAction } from "@/app/actions";
import { hasRecoveryCode } from "@/lib/accounts";
import { appointmentsOn, busyDays } from "@/lib/appointments";
import { backupStatus, backupWarning } from "@/lib/backup";
import { MISSED_CALLS } from "@/lib/features";
import { openCalls } from "@/lib/followup";
import { paperworkAlerts } from "@/lib/paperwork";
import { dueReminders } from "@/lib/reminders";
import { formatPhone } from "@/lib/patients";
import { requireUser } from "@/lib/session";
import { BUSY } from "@/lib/statuses";
import { dateKey, formatDay, formatTime, isDateKey } from "@/lib/time";
import { type ReviewItem, reviewList } from "@/lib/whatsapp/review";

/** Texto para cada tipo de respuesta de WhatsApp que necesita una persona. */
const REVIEW_LABEL: Record<string, string> = {
  no_review: "No podrá ir",
  reprog_review: "Pidió reprogramar",
};

const SHORTCUTS: { href: string; label: string; icon: IconName }[] = [
  { href: "/manana", label: "Tu mañana", icon: "sun" },
  { href: "/seguimiento", label: "Seguimiento", icon: "chat" },
  { href: "/caja/cobrar", label: "Cobrar", icon: "wallet" },
  { href: "/pacientes/nuevo", label: "Paciente nuevo", icon: "userPlus" },
];

export default async function AgendaPage({ searchParams }: { searchParams: Promise<{ dia?: string }> }) {
  const user = await requireUser();
  const { dia } = await searchParams;
  const today = dateKey();
  const day = dia && isDateKey(dia) ? dia : today;
  const appointments = await appointmentsOn(user, day);
  const active = appointments.filter((a) => BUSY.includes(a.status));
  const pending = active.filter((a) => a.status === "Pendiente").length;
  const now = new Date();
  const warning = user.role === "odontologo" ? backupWarning(await backupStatus(user), now) : null;
  const needsCode = user.role === "odontologo" && !(await hasRecoveryCode(user));

  const alerts = user.role === "odontologo" && day === today ? await paperworkAlerts(user) : [];

  const calls = MISSED_CALLS ? (await openCalls(user)).length : 0;
  const toSend = (await dueReminders(user, now)).filter(({ visit }) => visit.whatsapp_opt_in).length;

  // La próxima cita de hoy que todavía no ha terminado.
  const next = day === today ? appointments.find((a) => ["Pendiente", "Confirmada", "En camino", "En sala"].includes(a.status) && new Date(a.ends_at) > now) : undefined;
  const busy = await busyDays(user, weekStart(day), 7);
  const reviews = await reviewList(user, now);

  return (
    <div className="stack">
      <AutoRefresh />
      <div className="split">
        <div>
          <h1>{day === today ? "Hoy" : formatDay(day)}</h1>
          <p className="muted small">{day === today ? formatDay(day) : "Agenda del día"}</p>
        </div>
        <Link className="button primary" href={`/citas/nueva?dia=${day}`}><Icon name="plus" size={18} /> Nueva cita</Link>
      </div>
      <WeekStrip selected={day} today={today} busy={busy} />
      {next && (
        <section className="hero" aria-label="Próxima cita">
          <p className="label">{new Date(next.starts_at) <= now ? "Ahora" : "Próxima cita"}</p>
          <div className="person">
            <Avatar name={next.patient_name} large />
            <div className="grow">
              <p><Link href={`/pacientes/${next.patient_id}`}><strong>{next.patient_name}</strong></Link></p>
              <p className="small">{next.reason || "Sin motivo"}</p>
            </div>
          </div>
          <p className="when"><Icon name="clock" size={18} /> {formatTime(new Date(next.starts_at))} – {formatTime(new Date(next.ends_at))} · {next.status}</p>
          <div className="actions">
            {next.phone && <a className="button grow" href={`tel:${next.phone}`} aria-label={`Llamar ${formatPhone(next.phone)}`}><Icon name="phone" size={18} /> Llamar</a>}
            <Link className="button solid grow" href={`/pacientes/${next.patient_id}`}>Ver ficha</Link>
          </div>
        </section>
      )}
      <nav className="tiles" aria-label="Accesos">
        {SHORTCUTS.map((s) => (
          <Link key={s.href} className="tile" href={s.href}>
            <i><Icon name={s.icon} size={22} /></i>
            {s.label}
          </Link>
        ))}
      </nav>
      {toSend > 0 && (
        <p className="notice warn">
          {toSend} {toSend === 1 ? "recordatorio" : "recordatorios"} por enviar. <Link href="/manana">Enviar ahora</Link>
        </p>
      )}
      {warning && <p className="notice warn">{warning} <Link href="/ajustes">Revisar respaldo</Link></p>}
      {needsCode && <p className="notice warn">Si olvida su contraseña necesitará un código de recuperación. <Link href="/ajustes">Generarlo</Link></p>}
      {alerts.length > 0 && (
        <p className="notice warn">
          <strong>Papeleo:</strong> {alerts.slice(0, 3).join(" ")}{alerts.length > 3 ? ` Y ${alerts.length - 3} más.` : ""} <Link href="/papeleo">Ver</Link>
        </p>
      )}
      {reviews.length > 0 && (
        <section className="list-grid" aria-label="Respuestas por revisar">
          <h2>Respuestas por revisar</h2>
          {reviews.map((r) => <ReviewCard key={r.id} review={r} />)}
        </section>
      )}
      <p>{active.length} {active.length === 1 ? "cita" : "citas"}{pending ? ` · ${pending} sin confirmar` : ""}</p>
      {appointments.length === 0 && <p className="empty">No hay citas este día.</p>}
      <div className="cards-grid">
        {appointments.map((a) => (
          <AppointmentCard key={a.id} appointment={a} role={user.role} started={new Date(a.starts_at) <= now} />
        ))}
      </div>
    </div>
  );
}

/** Una respuesta de WhatsApp que pide llamada. Solo datos de cita y paciente, sin texto de los mensajes. */
function ReviewCard({ review: r }: { review: ReviewItem }) {
  return (
    <article className="card">
      <p>
        <strong>{r.patient_name ?? "Paciente"}</strong> · {REVIEW_LABEL[r.action] ?? "Respuesta por revisar"}
        {r.starts_at && <> · cita {formatDay(dateKey(r.starts_at))}, {formatTime(r.starts_at)}</>}
      </p>
      <div className="actions">
        {r.phone && <a className="button grow" href={`tel:${r.phone}`}><Icon name="phone" size={18} /> Llamar</a>}
        {r.appointment_id && <Link className="button grow" href={`/citas/${r.appointment_id}`}>Ver cita</Link>}
      </div>
      <ActionForm action={markReviewedAction.bind(null, r.id)} submit="Listo" buttonClass="button solid" />
    </article>
  );
}
