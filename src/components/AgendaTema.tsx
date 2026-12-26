import type { ReactNode } from "react";
import Link from "next/link";
import { statusAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import AppointmentCard, { accionPrincipal, VERB } from "@/components/AppointmentCard";
import Avatar from "@/components/Avatar";
import Icon, { IconName } from "@/components/Icon";
import Llamar from "@/components/Llamar";
import Reminder from "@/components/Reminder";
import WeekStrip from "@/components/WeekStrip";
import type { Appointment } from "@/lib/appointments";
import type { User } from "@/lib/core";
import type { Medico } from "@/lib/doctors";
import type { MessageData } from "@/lib/messages";
import { shortName } from "@/lib/messages";
import { esClinico } from "@/lib/permisos";
import type { Visit } from "@/lib/reminders";
import { Status, TRANSITIONS } from "@/lib/statuses";
import type { Tema } from "@/lib/temas";
import { addDays, dateKey, formatDay, formatTime } from "@/lib/time";

export type Acceso = { href: string; label: string; icon: IconName };

type Props = {
  tema: Tema;
  user: User;
  day: string;
  today: string;
  now: Date;
  medico?: string;
  filtro?: string;
  filtros: Medico[];
  medicoDe: (id: string | null) => Medico | undefined;
  citas: Appointment[];
  /** Con menos de dos sedes activas va vacía. */
  sedes: { id: string; name: string }[];
  sede?: string;
  next?: Appointment;
  cruzadas: Map<string, Pick<Appointment, "starts_at">>;
  recordar: Map<string, { visit: Visit; data: MessageData }>;
  /** Días con citas dentro de la rejilla del mes. */
  busy: Set<string>;
  accesos: Acceso[];
  porHacer: { href: string; titulo: string; detalle: string; icon: IconName }[];
  avisos: ReactNode;
  revisar: ReactNode;
};

const POR_ATENDER: Status[] = ["Pendiente", "Confirmada", "En camino", "En sala"];
const ESTADOS: [Status, string][] = [["Atendida", "Atendidas"], ["En sala", "En sala"], ["En camino", "En camino"], ["Confirmada", "Confirmadas"], ["Pendiente", "Pendientes"]];
const clase = (s: Status) => `status-${s.replace(/\s/g, "-").toLowerCase()}`;
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

function saludo(now: Date) {
  const hora = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Caracas", hour: "numeric", hourCycle: "h23" }).format(now));
  return hora < 12 ? "Buenos días" : hora < 19 ? "Buenas tardes" : "Buenas noches";
}

/**
 * La Agenda de los temas: las mismas citas, permisos y acciones que la de siempre, en otra composición.
 * Cada tema la acomoda desde temas.css. Aquí no va dinero: solo el acceso «Cobrar».
 */
export default function AgendaTema(p: Props) {
  const { tema, user, day, today, now, citas, next, medicoDe } = p;
  const hoy = day === today;
  const hola = `${saludo(now)}, ${shortName(user.fullName)}`;
  const conClinica = tema === "celeste" || tema === "vivo" || tema === "menta";
  const titulo = !hoy ? formatDay(day) : tema === "black" ? "Agenda" : conClinica ? user.clinicName : hola;
  const qSede = p.sede ? `&branch_id=${p.sede}` : "";
  const qMedico = p.medico ? `&medico=${p.medico}` : "";
  const q = qMedico + qSede;
  const porAtender = citas.filter((a) => POR_ATENDER.includes(a.status));
  const otras = citas.filter((a) => !POR_ATENDER.includes(a.status));
  const cuenta = (s: Status) => citas.filter((a) => a.status === s).length;
  const enSala = citas.filter((a) => a.status === "En sala" || a.status === "En camino");
  const porConfirmar = citas.filter((a) => a.status === "Pendiente" && new Date(a.starts_at) > now);

  const fila = (a: Appointment) => (
    <li key={a.id} className={a.id === next?.id ? "sig" : undefined} data-medico={medicoDe(a.doctor_id)?.color}>
      <AppointmentCard
        fila
        conSede={p.sedes.length > 0}
        appointment={a}
        cruce={p.cruzadas.get(a.id)}
        role={user.role}
        started={new Date(a.starts_at) <= now}
        medico={medicoDe(a.doctor_id)}
        recordar={p.recordar.get(a.id)}
      />
    </li>
  );
  const persona = (a: Appointment, detalle: string) => (
    <div className="at-q">
      <Link href={`/pacientes/${a.patient_id}`}>{a.patient_name}</Link>
      <span>{formatTime(new Date(a.starts_at))} · {detalle}</span>
    </div>
  );
  const principal = next && accionPrincipal(next.status, TRANSITIONS[next.status]);

  return (
    <div className="agenda-tema">
      {p.avisos}
      <header className="at-cabeza">
        <div>
          {/* En el teléfono el consultorio ya está en la cabecera: aquí va el saludo, una sola vez (at-pc y at-tel). */}
          <h1>{!hoy || tema === "black" ? titulo : conClinica ? <><span className="at-pc">{titulo}</span><span className="at-tel at-saludo">{hola}</span></> : <span className="at-saludo">{hola}</span>}</h1>
          <p>
            {(tema === "black" || (conClinica && !hoy)) && <span className="at-pc">{user.clinicName} · </span>}
            {hoy ? formatDay(day) : "Agenda del día"}
            {conClinica && hoy && <span className="at-pc"> · {hola}</span>}
            {tema === "black" && hoy && <span className="at-tel at-saludo"> · {hola}</span>}
          </p>
        </div>
        {p.filtros.length > 0 && (
          <nav className="at-filtro" aria-label="Filtrar por médico">
            <Link className={p.filtro ? undefined : "on"} href={`/?dia=${day}&medico=todos${qSede}`}>Todos</Link>
            {p.filtros.map((m) => (
              <Link key={m.id} className={p.filtro === (m.id || "dueno") ? "on" : undefined} href={`/?dia=${day}&medico=${m.id || "dueno"}${qSede}`}>
                <span className="punto" data-medico={m.color} />{m.nombre}
              </Link>
            ))}
          </nav>
        )}
        {p.sedes.length > 0 && (
          <nav className="at-filtro" aria-label="Filtrar por sede">
            <Link className={p.sede ? undefined : "on"} href={`/?dia=${day}${qMedico}`}>Todas las sedes</Link>
            {p.sedes.map((b) => (
              <Link key={b.id} className={p.sede === b.id ? "on" : undefined} href={`/?dia=${day}${qMedico}&branch_id=${b.id}`}>{b.name}</Link>
            ))}
          </nav>
        )}
        <Link className="button primary" href={`/citas/nueva?dia=${day}`}><Icon name="plus" size={18} /> <span className="at-nueva">Nueva cita</span></Link>
        <span className="at-yo" title={user.fullName}><Avatar name={user.fullName} /></span>
      </header>

      <div className="at-semana"><WeekStrip selected={day} today={today} busy={p.busy} medico={p.medico} sede={p.sede} /></div>

      <div className="at-rejilla">
        <div className="at-principal">
          {hoy && (
            <section className="at-prox" aria-label="Próxima cita">
              <p className="at-eti">{next && new Date(next.starts_at) <= now ? "Ahora" : "Próxima cita"}</p>
              {!next ? <p className="at-vacio">No quedan citas por atender hoy.</p> : (
                <>
                  <p className="at-hora">
                    <b>{formatTime(new Date(next.starts_at)).replace(/\s*[ap]\.\s?m\./, "")}</b>
                    <span>{formatTime(new Date(next.starts_at)).match(/[ap]\.\s?m\./)?.[0]}</span>
                  </p>
                  <div className="at-quien">
                    <h2><Link href={`/pacientes/${next.patient_id}`}>{next.patient_name}</Link></h2>
                    <p>{[next.reason || "Sin motivo", medicoDe(next.doctor_id)?.nombre].filter(Boolean).join(" · ")}</p>
                    <span className={clase(next.status)}><span className="badge">{next.status}</span></span>
                  </div>
                  <div className="at-acc">
                    {principal && <ActionForm action={statusAction.bind(null, next.id, principal)} submit={VERB[principal]} className="inline" buttonClass="button uno" />}
                    {esClinico(user) && next.status === "En sala" && <Link className="button" href={`/pacientes/${next.patient_id}/evolucion?cita=${next.id}`}>Escribir evolución</Link>}
                    {next.phone && <Llamar phone={next.phone} copiar={false} className="button solo-tactil" label={`Llamar ${next.patient_name}`}><Icon name="phone" size={18} /> <span className="at-txt">Llamar</span></Llamar>}
                    <Link className="button at-ficha" href={`/pacientes/${next.patient_id}`}><span className="at-ico"><Icon name="file" size={18} /></span><span className="at-txt">Ver ficha</span></Link>
                  </div>
                </>
              )}
            </section>
          )}

          <nav className="at-accesos" aria-label="Accesos">
            {p.accesos.map((s) => (
              <Link key={s.href} href={s.href}><Icon name={s.icon} size={20} /><span>{s.label}</span></Link>
            ))}
          </nav>

          <section className="at-citas" aria-label="Citas del día">
            <div className="at-cab">
              <h2>{hoy ? "Citas por atender" : "Citas del día"}</h2>
              <p>
                {[
                  plural(citas.length, "cita", "citas") + (hoy ? " hoy" : ""),
                  cuenta("Atendida") ? plural(cuenta("Atendida"), "atendida", "atendidas") : "",
                  cuenta("No asistió") ? plural(cuenta("No asistió"), "no asistió", "no asistieron") : "",
                ].filter(Boolean).join(" · ")}
              </p>
            </div>
            {tema === "black" && citas.length > 0 && (
              <div className="at-estados">
                {ESTADOS.map(([s, nombre]) => (
                  <div key={s} className={clase(s)} style={{ flexGrow: cuenta(s) }}><i /><p><span>{nombre}</span><b>{cuenta(s)}</b></p></div>
                ))}
              </div>
            )}
            {porAtender.length === 0 && <p className="at-vacio">{citas.length ? "No quedan citas por atender." : "No hay citas este día."}</p>}
            <ul>{porAtender.map(fila)}</ul>
            {otras.length > 0 && (
              <details className="at-otras" open={!porAtender.length}>
                <summary>Atendidas y otras ({otras.length})</summary>
                <ul>{otras.map(fila)}</ul>
              </details>
            )}
          </section>
        </div>

        <aside className="at-lado">
          <Mes day={day} today={today} busy={p.busy} q={q} />
          {hoy && (
            <section className="at-sala">
              <div className="at-cab"><h2>Sala de espera</h2><p className="at-cuenta">{cuenta("En sala")} en sala</p></div>
              {enSala.length === 0 ? <p className="at-vacio">Nadie en sala todavía.</p> : (
                <ul>
                  {enSala.map((a) => (
                    <li key={a.id}>{persona(a, medicoDe(a.doctor_id)?.nombre ?? (a.reason || "Sin motivo"))}<span className={clase(a.status)}><span className="badge">{a.status}</span></span></li>
                  ))}
                </ul>
              )}
            </section>
          )}
          {porConfirmar.length > 0 && (
            <section className="at-conf">
              <div className="at-cab"><h2>Por confirmar</h2><p className="at-cuenta">{porConfirmar.length}</p></div>
              <ul>
                {porConfirmar.map((a) => {
                  const r = p.recordar.get(a.id);
                  return (
                    <li key={a.id}>
                      {persona(a, a.reason || "Sin motivo")}
                      {r && <div className="at-rec"><Reminder visit={r.visit} kind={r.visit.starts_at.getTime() - now.getTime() <= 2 * 3_600_000 ? "2h" : "24h"} data={r.data} label="Enviar recordatorio" /></div>}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          <section className="at-hacer">
            <div className="at-cab"><h2>Por hacer</h2></div>
            {p.porHacer.length === 0 ? <p className="at-vacio">Nada pendiente.</p> : (
              <ul>
                {p.porHacer.map((x) => (
                  <li key={x.href}>
                    <Link href={x.href}><Icon name={x.icon} size={18} /><span><b>{x.titulo}</b><small>{x.detalle}</small></span><Icon name="right" size={16} /></Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
      {p.revisar}
    </div>
  );
}

/** El mes del día elegido, con un punto en los días con citas. */
function Mes({ day, today, busy, q }: { day: string; today: string; busy: Set<string>; q: string }) {
  const primero = `${day.slice(0, 8)}01`;
  const inicio = inicioDeRejilla(day);
  const siguiente = `${addDays(primero, 32).slice(0, 8)}01`;
  const dias = Array.from({ length: 42 }, (_, i) => addDays(inicio, i));
  const semanas = dias[35] < siguiente ? 6 : 5;
  const nombre = new Intl.DateTimeFormat("es-VE", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${primero}T12:00:00Z`));
  return (
    <section className="at-cal" aria-label="Calendario">
      <div className="at-cab">
        <h2 className="month">{nombre}</h2>
        <Link href={`/?dia=${addDays(primero, -1).slice(0, 8)}01${q}`} aria-label="Mes anterior"><Icon name="left" size={18} /></Link>
        <Link href={`/?dia=${siguiente}${q}`} aria-label="Mes siguiente"><Icon name="right" size={18} /></Link>
      </div>
      <nav className="at-mes" aria-label="Días del mes">
        {["lu", "ma", "mi", "ju", "vi", "sá", "do"].map((d) => <span key={d} className="ds">{d}</span>)}
        {dias.slice(0, semanas * 7).map((d) => (
          <Link
            key={d}
            className={[d.slice(0, 7) !== day.slice(0, 7) && "fuera", d === day && "sel", d === today && "hoy", busy.has(d) && "con"].filter(Boolean).join(" ")}
            href={d === today && !q ? "/" : `/?dia=${d}${q}`}
            aria-current={d === day ? "date" : undefined}
            aria-label={`${formatDay(d)}${busy.has(d) ? ", con citas" : ""}`}
          >
            {Number(d.slice(8))}
          </Link>
        ))}
      </nav>
    </section>
  );
}

/** Lunes de la semana en que empieza el mes del día. */
export function inicioDeRejilla(day: string): string {
  const primero = `${day.slice(0, 8)}01`;
  return addDays(primero, -((new Date(`${primero}T12:00:00Z`).getUTCDay() + 6) % 7));
}
