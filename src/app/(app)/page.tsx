import Link from "next/link";
import AppointmentCard from "@/components/AppointmentCard";
import ActionForm from "@/components/ActionForm";
import AgendaTema, { inicioDeRejilla } from "@/components/AgendaTema";
import AutoRefresh from "@/components/AutoRefresh";
import EmailReminder from "@/components/EmailReminder";
import AvisoTemporal from "@/components/AvisoTemporal";
import Avatar from "@/components/Avatar";
import Icon, { IconName } from "@/components/Icon";
import WeekStrip, { weekStart } from "@/components/WeekStrip";
import { markReviewedAction } from "@/app/actions";
import { appointmentsOn, busyDays, cruces } from "@/lib/appointments";
import { activeBranches } from "@/lib/branches";
import { MISSED_CALLS } from "@/lib/features";
import { atendio, hayVarios, medicos } from "@/lib/doctors";
import { openCalls } from "@/lib/followup";
import { paperworkAlerts } from "@/lib/paperwork";
import { type Clave, esAdmin, puede } from "@/lib/permisos";
import { dayVisits, dueReminders, messageData } from "@/lib/reminders";
import { formatPhone } from "@/lib/patients";
import { referrals } from "@/lib/referrals";
import { requirePermiso } from "@/lib/guardas";
import { temaActual } from "@/lib/tema-actual";
import { BUSY } from "@/lib/statuses";
import { dateKey, formatDay, formatTime, isDateKey } from "@/lib/time";
import { type ReviewItem, reviewList } from "@/lib/whatsapp/review";
import Llamar from "@/components/Llamar";

/** Texto para cada tipo de respuesta de WhatsApp que necesita una persona. */
const REVIEW_LABEL: Record<string, string> = {
  no_review: "No podrá ir",
  reprog_review: "Pidió reprogramar",
  cancelled_wa: "Canceló por WhatsApp",
  moved_wa: "Reprogramó por WhatsApp",
  confirm_review: "Confirmó por WhatsApp",
  ask_cancel: "Pidió cancelar o dijo que no: falta que confirme con 1 o CANCELAR",
  kept_wa: "Decidió no cancelar",
  ask_unclear: "Respuesta dudosa sobre cancelar",
  manual_hold: "Respondió durante un chat de recepción",
  reschedule_offered: "Pidió reprogramar: se le ofrecieron horarios",
  offer_unrecognized: "Respondió otra cosa a los horarios ofrecidos",
  offer_expired: "Eligió un horario cuando la oferta ya había vencido",
  offer_unseen: "Respondió antes de recibir los horarios",
  offer_stale: "Quiso reprogramar una cita que ya cambió",
  gestion_shared: "Escribió por una cita: varios pacientes usan este número",
  gestion_not_found: "Escribió por una cita y su número no está registrado",
  gestion_no_consent: "Escribió por su cita, pero no autorizó avisos por WhatsApp",
  gestion_optout: "Escribió por su cita, pero no recibe avisos (BAJA)",
  ai_escalated: "El asistente pide atención de recepción",
  ai_booked: "Cita nueva agendada por el asistente",
  ai_changed: "Cita cambiada por el asistente",
  sim_ai_booked: "Modo prueba: el asistente habría agendado",
  sim_ai_changed: "Modo prueba: el asistente habría cambiado una cita",
  booking_shared: "Pidió cita: varios pacientes usan este número",
  booking_duplicate_doc: "Pidió cita: su documento ya está registrado",
  booking_optout: "Pidió cita, pero no recibe avisos (BAJA)",
  booking_no_slots: "Pidió cita: no hay horarios disponibles",
  booking_unseen: "Respondió antes de recibir los horarios",
  booking_unrecognized: "Respondió otra cosa mientras agendaba",
  booking_no_consent: "Quiere cita, pero no autorizó avisos por WhatsApp",
  booked_wa: "Paciente nuevo agendó por WhatsApp",
  sim_booking_no_consent: "Modo prueba: no autorizó avisos",
  sim_reschedule_offered: "Modo prueba: habría ofrecido horarios",
  sim_confirm: "Modo prueba: habría confirmado",
  sim_ask_cancel: "Modo prueba: habría preguntado si cancela",
  sim_cancelled_wa: "Modo prueba: habría cancelado",
  sim_kept_wa: "Modo prueba: habría mantenido la cita",
};

const SHORTCUTS: { href: Clave; label: string; icon: IconName; tono: string }[] = [
  { href: "/manana", label: "Tu mañana", icon: "sun", tono: "ambar" },
  { href: "/seguimiento", label: "Seguimiento", icon: "chat", tono: "violeta" },
  { href: "/caja/cobrar", label: "Cobrar", icon: "wallet", tono: "verde" },
  { href: "/pacientes/nuevo", label: "Paciente nuevo", icon: "userPlus", tono: "azul" },
];

export default async function AgendaPage({ searchParams }: { searchParams: Promise<{ dia?: string; medico?: string; branch_id?: string }> }) {
  const user = await requirePermiso("/");
  const { dia, medico, branch_id } = await searchParams;
  const today = dateKey();
  const day = dia && isDateKey(dia) ? dia : today;
  const todos = await medicos(user);
  // En la dirección, el dueño es «dueno».
  const clave = (id: string | null) => id || "dueno";
  const delDia = await appointmentsOn(user, day);
  const filtros = hayVarios(todos) ? todos.filter((m) => m.activo || delDia.some((a) => a.doctor_id === m.id)) : [];
  // La agenda de un médico Asistencial abre en lo suyo; «Todos» la muestra entera.
  const pedido = medico ?? (user.role === "asistencial" && user.doctorId ? user.doctorId : undefined);
  const filtro = filtros.some((m) => clave(m.id) === pedido) ? pedido : undefined;
  const activas = await activeBranches(user);
  const sedes = activas.length >= 2 ? activas : [];
  const sede = sedes.find((b) => b.id === branch_id)?.id;
  const appointments = delDia.filter((a) => (!filtro || clave(a.doctor_id) === filtro) && (!sede || a.branch_id === sede));
  // Sobre todo el día: el filtro por médico no debe esconder el cruce.
  const cruzadas = cruces(delDia);
  const porAgendar = (await referrals(user)).filter((r) => r.status === "pendiente").length;
  const active = appointments.filter((a) => BUSY.includes(a.status));
  const pending = active.filter((a) => a.status === "Pendiente").length;
  const now = new Date();

  const alerts = esAdmin(user) && day === today ? await paperworkAlerts(user) : [];

  const calls = MISSED_CALLS ? (await openCalls(user)).length : 0;
  const toSend = (await dueReminders(user, now)).filter(({ visit }) => visit.whatsapp_opt_in).length;

  // La próxima cita de hoy que todavía no ha terminado.
  const next = day === today ? appointments.find((a) => ["Pendiente", "Confirmada", "En camino", "En sala"].includes(a.status) && new Date(a.ends_at) > now) : undefined;
  const tema = await temaActual();
  // Los temas dibujan el mes entero; White, la semana.
  const busy = tema === "white" ? await busyDays(user, weekStart(day), 7) : await busyDays(user, inicioDeRejilla(day), 42);
  // Datos para «Enviar recordatorio» en las citas que están por venir.
  const porVenir = (await dayVisits(user, day)).filter((v) => (v.status === "Pendiente" || v.status === "Confirmada") && v.starts_at > now);
  const recordar = new Map(await Promise.all(porVenir.map(async (visit) => [visit.id, { visit, data: await messageData(user, visit) }] as const)));
  const reviews = await reviewList(user, now);
  const medicoDe = (id: string | null) => (atendio(todos, id) ? todos.find((m) => m.id === (id ?? "")) : undefined);
  const revisar = reviews.length > 0 && (
    <section id="revisar" className="list-grid" aria-label="Respuestas por revisar">
      <h2>Respuestas por revisar</h2>
      {reviews.map((r) => <ReviewCard key={r.id} review={r} />)}
    </section>
  );
  const avisos = (
    <>
      <AutoRefresh />
      <AvisoTemporal user={user} />
      <EmailReminder user={user} />
    </>
  );

  if (tema !== "white") {
    const porHacer: Parameters<typeof AgendaTema>[0]["porHacer"] = [];
    if (reviews.length) porHacer.push({ href: "#revisar", icon: "chat", titulo: `${reviews.length} ${reviews.length === 1 ? "respuesta" : "respuestas"} por revisar`, detalle: "Ver abajo" });
    if (porAgendar) porHacer.push({ href: "/remisiones", icon: "userPlus", titulo: `${porAgendar} ${porAgendar === 1 ? "remisión" : "remisiones"} por agendar`, detalle: "Ver" });
    if (toSend) porHacer.push({ href: "/manana", icon: "clock", titulo: `${toSend} ${toSend === 1 ? "recordatorio" : "recordatorios"} por enviar`, detalle: "Enviar ahora" });
    if (alerts.length) porHacer.push({ href: "/papeleo", icon: "file", titulo: "Papeleo", detalle: alerts.slice(0, 3).join(" ") + (alerts.length > 3 ? ` Y ${alerts.length - 3} más.` : "") });
    return (
      <AgendaTema
        tema={tema} user={user} day={day} today={today} now={now}
        medico={medico ?? filtro} filtro={filtro} filtros={filtros} medicoDe={medicoDe}
        sedes={sedes} sede={sede}
        citas={appointments} next={next} cruzadas={cruzadas} recordar={recordar} busy={busy}
        accesos={SHORTCUTS.filter((s) => puede(user, s.href))} porHacer={porHacer}
        avisos={avisos} revisar={revisar}
      />
    );
  }

  return (
    <div className="stack">
      {avisos}
      <div className="split">
        <div>
          <h1>{day === today ? "Hoy" : formatDay(day)}</h1>
          <p className="muted small">{day === today ? formatDay(day) : "Agenda del día"}</p>
        </div>
        <Link className="button primary" href={`/citas/nueva?dia=${day}`}><Icon name="plus" size={18} /> Nueva cita</Link>
      </div>
      <WeekStrip selected={day} today={today} busy={busy} medico={medico ?? filtro} sede={sede} />
      {filtros.length > 0 && (
        <nav className="actions" aria-label="Filtrar por médico">
          <Link className={filtro ? "button chip" : "button chip selected"} href={`/?dia=${day}&medico=todos${sede ? `&branch_id=${sede}` : ""}`}>Todos</Link>
          {filtros.map((m) => (
            <Link key={m.id} className={filtro === clave(m.id) ? "button chip selected" : "button chip"} href={`/?dia=${day}&medico=${clave(m.id)}${sede ? `&branch_id=${sede}` : ""}`}>
              <span className="punto" data-medico={m.color} />{m.nombre}
            </Link>
          ))}
        </nav>
      )}
      {sedes.length > 0 && (
        <nav className="actions" aria-label="Filtrar por sede">
          {[{ id: "", name: "Todas las sedes" }, ...sedes].map((b) => (
            <Link key={b.id} className={(sede ?? "") === b.id ? "button chip selected" : "button chip"} href={`/?dia=${day}${medico ? `&medico=${medico}` : ""}${b.id ? `&branch_id=${b.id}` : ""}`}>{b.name}</Link>
          ))}
        </nav>
      )}
      {next && (
        <section className="hero" aria-label="Próxima cita">
          <p className="label">{new Date(next.starts_at) <= now ? "Ahora" : "Próxima cita"}</p>
          <div className="person">
            <Avatar name={next.patient_name} large />
            <div className="grow">
              <p><Link href={`/pacientes/${next.patient_id}`}><strong>{next.patient_name}</strong></Link></p>
              <p className="small">{next.reason || "Sin motivo"}{next.phone && <span className="solo-raton"> · {formatPhone(next.phone)}</span>}</p>
            </div>
          </div>
          <p className="when"><Icon name="clock" size={18} /> {formatTime(new Date(next.starts_at))} – {formatTime(new Date(next.ends_at))} · {next.status}</p>
          <div className="actions">
            {next.phone && <Llamar phone={next.phone} copiar={false} className="button grow solo-tactil" label={`Llamar ${formatPhone(next.phone)}`}><Icon name="phone" size={18} /> Llamar</Llamar>}
            <Link className="button solid grow" href={`/pacientes/${next.patient_id}`}>Ver ficha</Link>
          </div>
        </section>
      )}
      <nav className="tiles" aria-label="Accesos">
        {SHORTCUTS.filter((s) => puede(user, s.href)).map((s) => (
          <Link key={s.href} className="tile" href={s.href} data-tono={s.tono}>
            <i><Icon name={s.icon} size={26} /></i>
            {s.label}
          </Link>
        ))}
      </nav>
      {toSend > 0 && (
        <p className="notice warn">
          {toSend} {toSend === 1 ? "recordatorio" : "recordatorios"} por enviar. <Link href="/manana">Enviar ahora</Link>
        </p>
      )}
      {porAgendar > 0 && (
        <p className="notice warn">
          {porAgendar} {porAgendar === 1 ? "remisión" : "remisiones"} por agendar. <Link href="/remisiones">Ver</Link>
        </p>
      )}
      {alerts.length > 0 && (
        <p className="notice warn">
          <strong>Papeleo:</strong> {alerts.slice(0, 3).join(" ")}{alerts.length > 3 ? ` Y ${alerts.length - 3} más.` : ""} <Link href="/papeleo">Ver</Link>
        </p>
      )}
      {revisar}
      <p>{active.length} {active.length === 1 ? "cita" : "citas"}{pending ? ` · ${pending} sin confirmar` : ""}</p>
      {appointments.length === 0 && <p className="empty">No hay citas este día.</p>}
      <div className="cards-grid">
        {appointments.map((a) => (
          <AppointmentCard
            key={a.id}
            conSede={sedes.length > 0}
            appointment={a}
            cruce={cruzadas.get(a.id)}
            role={user.role}
            started={new Date(a.starts_at) <= now}
            medico={medicoDe(a.doctor_id)}
            recordar={recordar.get(a.id)}
          />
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
        {r.phone && <span className="solo-raton"> · {formatPhone(r.phone)}</span>}
      </p>
      <div className="actions">
        {r.phone && <Llamar phone={r.phone} className="button grow solo-tactil"><Icon name="phone" size={18} /> Llamar</Llamar>}
        {r.appointment_id && <Link className="button grow" href={`/citas/${r.appointment_id}`}>Ver cita</Link>}
      </div>
      <ActionForm action={markReviewedAction.bind(null, r.id)} submit="Listo" buttonClass="button solid" />
    </article>
  );
}
