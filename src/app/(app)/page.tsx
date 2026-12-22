import Link from "next/link";
import AppointmentCard from "@/components/AppointmentCard";
import AutoRefresh from "@/components/AutoRefresh";
import Avatar from "@/components/Avatar";
import Icon, { IconName } from "@/components/Icon";
import WeekStrip, { weekStart } from "@/components/WeekStrip";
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
  const next = day === today ? appointments.find((a) => ["Pendiente", "Confirmada", "En sala"].includes(a.status) && new Date(a.ends_at) > now) : undefined;
  const busy = await busyDays(user, weekStart(day), 7);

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
      <p>{active.length} {active.length === 1 ? "cita" : "citas"}{pending ? ` · ${pending} sin confirmar` : ""}</p>
      {appointments.length === 0 && <p className="empty">No hay citas este día.</p>}
      {appointments.map((a) => (
        <AppointmentCard key={a.id} appointment={a} role={user.role} started={new Date(a.starts_at) <= now} />
      ))}
    </div>
  );
}
