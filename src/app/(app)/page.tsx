import Link from "next/link";
import AppointmentCard from "@/components/AppointmentCard";
import AutoRefresh from "@/components/AutoRefresh";
import { hasRecoveryCode } from "@/lib/accounts";
import { appointmentsOn } from "@/lib/appointments";
import { backupStatus, backupWarning } from "@/lib/backup";
import { paperworkAlerts } from "@/lib/paperwork";
import { dueReminders } from "@/lib/reminders";
import { requireUser } from "@/lib/session";
import { BUSY } from "@/lib/statuses";
import { addDays, dateKey, formatDay, isDateKey } from "@/lib/time";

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

  const toSend = (await dueReminders(user, now)).filter(({ visit }) => visit.whatsapp_opt_in).length;

  return (
    <div className="stack">
      <AutoRefresh />
      <div className="split">
        <h1>{day === today ? "Hoy" : formatDay(day)}</h1>
        <Link className="button primary" href={`/citas/nueva?dia=${day}`}>Nueva cita</Link>
      </div>
      {day === today && <p className="muted">{formatDay(day)}</p>}
      <div className="actions">
        <Link className="button" href={`/?dia=${addDays(day, -1)}`}>← Anterior</Link>
        {day !== today && <Link className="button" href="/">Hoy</Link>}
        <Link className="button" href={`/?dia=${addDays(day, 1)}`}>Siguiente →</Link>
        <Link className="button" href="/manana">Tu mañana</Link>
      </div>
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
