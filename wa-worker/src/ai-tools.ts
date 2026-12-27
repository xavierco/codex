// Fase 5.2: herramientas del Cerebro Haiku. Cada una corre en su propia transacción, con el candado de agenda del
// consultorio, y usa el mismo motor de disponibilidad y reserva que el flujo determinista.
import { randomUUID } from "node:crypto";
import { addDays, dayKey, daySlots, instant, nearest, SEARCH_DAYS, type Agenda } from "./availability.js";
import { agenda as bookingAgenda, createPatient, docExists, insertAppointment, offerWaitlist } from "./booking-flow.js";
import { renderBooking } from "./booking-messages.js";
import { listActiveBranches, type Branch } from "./branches.js";
import { parseDocument, parseName } from "./booking.js";
import { normalizeText } from "./parser.js";
import { fullName, maskDocument } from "./mask.js";
import { renderMessage, type ReminderKind } from "./messages.js";
import { agenda as apptAgenda, closeOffers, horizon, loadAppt, moveAppointment, type Ctx } from "./reschedule.js";

const PHONE_MATCH = "right(regexp_replace(coalesce(nullif(p.phone,''), p.guardian_phone, ''),'\\D','','g'),10)=right($2,10)";
const UPCOMING = ["Pendiente", "Confirmada"];
const MAX_SLOTS = 5;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// «8», «8:00», «08:00:00», «8 am», «2:00 p. m.» (\s cubre los espacios duros de es-VE).
const TIME_RE = /^(\d{1,2})(?::([0-5]\d)(?::00)?)?\s*(?:([ap])\s*\.?\s*m\s*\.?)?$/i;
/** DD/MM, DD/MM/AAAA o DD-MM-AAAA. */
const LOCAL_DATE_RE = /^(\d{1,2})(?:\/(\d{1,2})(?:\/(\d{4}))?|-(\d{1,2})-(\d{4}))$/;

const text = (description: string) => ({ type: "string", description });
const tool = (name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []) =>
  ({ name, description, input_schema: { type: "object", properties, required, additionalProperties: false } });
const APPT_ID = text("appointment_id devuelto por get_patient_context");
const DATE = text("Fecha AAAA-MM-DD (hora de Caracas)");
const TIME = text("Hora HH:MM de 24 h, tal como la devolvió check_available_slots");
const BRANCH_ID = text("branch_id de la sede elegida, de la lista «Sedes activas»");

export const TOOLS = [
  tool("get_patient_context", "Pacientes registrados con este número de teléfono y sus próximas citas (Pendiente o Confirmada)."),
  tool("get_clinic_info", "Nombre, dirección, teléfono y ficha de conocimiento del consultorio. Única fuente válida de precios, tratamientos, doctores, horarios de atención y formas de pago."),
  tool("check_available_slots", "Hasta 5 horarios libres reales. Sin fechas devuelve los más próximos. Para reprogramar, envíe exclude_appointment_id.",
    { date_from: DATE, date_to: text("Fin del rango AAAA-MM-DD (opcional)"), appointment_id: APPT_ID,
      exclude_appointment_id: text("Cita que se está reprogramando: su horario actual no se ofrece") }),
  tool("confirm_appointment", "Confirma la asistencia a una cita pendiente.", { appointment_id: APPT_ID }, ["appointment_id"]),
  tool("book_appointment", "Agenda una cita nueva. Con paciente registrado use patient_id; si el número no está registrado, pida antes nombre y apellido, cédula o pasaporte, y si autoriza recordatorios.",
    { date: DATE, time: TIME, patient_id: text("patient_id de get_patient_context"), full_name: text("Nombre y apellido (paciente nuevo)"),
      document: text("Cédula o pasaporte (paciente nuevo), p. ej. V-12345678"), consent_reminders: { type: "boolean", description: "El paciente nuevo autorizó recordatorios por WhatsApp" }, branch_id: BRANCH_ID },
    ["date", "time"]),
  tool("reschedule_appointment", "Mueve una cita existente a un horario libre que el paciente eligió.", { appointment_id: APPT_ID, date: DATE, time: TIME, branch_id: BRANCH_ID }, ["appointment_id", "date", "time"]),
  tool("cancel_appointment", "Cancela una cita. Solo después de que usted preguntó si desea cancelarla y el paciente respondió que sí.",
    { appointment_id: APPT_ID, confirmed_by_patient: { type: "boolean" } }, ["appointment_id", "confirmed_by_patient"]),
  tool("join_waitlist", "Anota en la lista de espera de un día sin horarios libres.", { date: DATE, patient_id: text("patient_id (opcional)") }, ["date"]),
  tool("escalate_to_reception", "Marca la conversación para que la atienda una persona: urgencias, precios o tratamientos no listados, reclamos o cualquier duda.",
    { reason: { type: "string", enum: ["urgencia", "precio_o_tratamiento", "reclamo", "otro"] } }, ["reason"]),
];

/** Lo que pasó durante el turno: decide la respuesta final sin depender de lo que redacte el modelo. */
export type TurnState = {
  /** Comprobantes de cambios ya hechos en la agenda: sustituyen la redacción del modelo. */
  receipts: string[];
  /** Cambio sin comprobante (lista de espera): texto si luego falla la API. */
  done: string[];
  escalated: boolean;
  booked: boolean;
  appointmentId: string | null;
  /** El asistente ya preguntó antes si desea cancelar. */
  askedCancel: boolean;
  /** Cita que la conversación está reprogramando: su horario actual no se vuelve a ofrecer. */
  rescheduling?: string;
  /** Últimos horarios consultados en este turno (para recordarlos en el siguiente). */
  offered?: { date: string; time: string; label: string }[];
};

type Patient = { id: string; full_name: string; sex: string | null; id_type: string | null; id_number: string | null; guardian_name: string | null; phone: string | null };
type Upcoming = { id: string; patient_id: string; status: string; starts_at: Date; branch_id: string | null; branch_name: string | null; branch_address: string | null };
type Input = Record<string, unknown>;
/** Error que se le devuelve al modelo para que corrija. */
export class ToolError extends Error {}

const patients = (c: Ctx) => c.q<Patient>(
  `select p.id, p.full_name, p.sex, p.id_type, p.id_number, p.guardian_name, p.phone from patients p where p.clinic_id=$1 and ${PHONE_MATCH} order by p.full_name`,
  [c.clinicId, c.phone]);
const upcoming = (c: Ctx) => c.q<Upcoming>(
  `select a.id, a.patient_id, a.status, a.starts_at, a.branch_id, b.name as branch_name, b.address as branch_address
   from appointments a join patients p on p.id=a.patient_id and p.clinic_id=a.clinic_id
   left join clinic_branches b on b.id=a.branch_id and b.clinic_id=a.clinic_id
   where a.clinic_id=$1 and ${PHONE_MATCH} and a.status = any($3) and a.starts_at > $4::timestamptz order by a.starts_at, a.id`,
  [c.clinicId, c.phone, UPCOMING, c.now.toISOString()]);

const fmtDay = new Intl.DateTimeFormat("es-VE", { timeZone: "America/Caracas", weekday: "long", day: "2-digit", month: "2-digit" });
const fmtTime = new Intl.DateTimeFormat("es-VE", { timeZone: "America/Caracas", hour: "numeric", minute: "2-digit", hour12: true });
const slot = (t: number | Date) => ({
  date: dayKey(t), time: new Date(+t - 4 * 3_600_000).toISOString().slice(11, 16), label: `${fmtDay.format(t)}, ${fmtTime.format(t)}`,
});

/** Hora a HH:MM de 24 h; null si no es válida. */
export function normalizeTime(value: unknown): string | null {
  const m = typeof value === "string" ? TIME_RE.exec(value.trim()) : null;
  if (!m) return null;
  const meridiem = m[3]?.toLowerCase();
  let hour = Number(m[1]);
  if (meridiem ? hour < 1 || hour > 12 : hour > 23) return null;
  if (meridiem) hour = (hour % 12) + (meridiem === "p" ? 12 : 0);
  return `${String(hour).padStart(2, "0")}:${m[2] ?? "00"}`;
}
/** Fecha a AAAA-MM-DD; sin año es la próxima vez que cae ese día desde hoy en Caracas. null si no existe en el calendario. */
export function normalizeDate(value: unknown, now: Date): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  const m = LOCAL_DATE_RE.exec(raw);
  if (!m) return realDate(raw);
  const monthDay = `${(m[2] ?? m[4]).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  const year = m[3] ?? m[5];
  if (year) return realDate(`${year}-${monthDay}`);
  const today = dayKey(now);
  const current = realDate(`${today.slice(0, 4)}-${monthDay}`);
  return current && current >= today ? current : realDate(`${Number(today.slice(0, 4)) + 1}-${monthDay}`);
}
/** La misma fecha si es AAAA-MM-DD y existe: «31/02» no se convierte en marzo. */
function realDate(iso: string): string | null {
  const at = DATE_RE.test(iso) ? Date.parse(`${iso}T00:00:00Z`) : NaN;
  return Number.isFinite(at) && new Date(at).toISOString().startsWith(iso) ? iso : null;
}

function day(c: Ctx, value: unknown): string {
  const date = normalizeDate(value, c.now);
  if (!date) throw new ToolError("fecha_invalida: use AAAA-MM-DD");
  if (date < dayKey(c.now) || date > addDays(dayKey(c.now), 180)) throw new ToolError("fecha_fuera_de_rango: si es del próximo año, use AAAA-MM-DD");
  return date;
}
function start(c: Ctx, input: Input): number {
  const time = normalizeTime(input.time);
  if (!time) throw new ToolError("hora_invalida: use HH:MM");
  return instant(day(c, input.date), time);
}
/** Solo un inicio que el motor real ofrece: nunca fuera de horario, en feriado, ocupado o con menos de una hora. */
function assertFree(at: number, a: Agenda, exclude?: number) {
  if (!daySlots(dayKey(at), a).includes(at)) {
    const free = daySlots(dayKey(at), a).filter((t) => t !== exclude);
    throw new ToolError(`horario_no_disponible; libres ese día: ${JSON.stringify(free.slice(0, MAX_SLOTS).map(slot))}`);
  }
}

async function clinicName(c: Ctx): Promise<string> {
  const [r] = await c.q<{ name: string }>("select name from clinics where id=$1", [c.clinicId]);
  return r?.name ?? "";
}

/** Datos del comprobante: a quién se escribe, paciente y documento enmascarado. */
async function who(c: Ctx, patient: Patient) {
  const toGuardian = !patient.phone && !!patient.guardian_name;
  return {
    name: fullName(toGuardian ? patient.guardian_name : patient.full_name),
    about: toGuardian ? fullName(patient.full_name) : "",
    sex: toGuardian ? null : patient.sex,
    doc: maskDocument(patient.id_number, patient.id_type),
    clinic: await clinicName(c),
  };
}
const receipt = async (c: Ctx, kind: ReminderKind, patient: Patient, startsAt: Date, branch?: { name: string; address: string }) =>
  renderMessage(kind, { ...(await who(c, patient)), startsAt, now: c.now, branch });

const branchOf = (a: Upcoming) => (a.branch_name ? { name: a.branch_name, address: a.branch_address ?? "" } : undefined);

/** La sede que mandó el modelo, si es una activa de ESTE consultorio; undefined si no mandó ninguna. */
function chosenBranch(active: Branch[], id: unknown): Branch | undefined {
  if (id === undefined || id === null || id === "") return undefined;
  const found = active.find((b) => b.id === id);
  if (!found) throw new ToolError(`sede_no_valida: use un branch_id de esta lista: ${JSON.stringify(active)}`);
  return found;
}

/** ¿Los datos que mandó el modelo hablan de este paciente y no de otra persona? */
function samePerson(patient: Patient, input: Input): boolean {
  const words = (v: unknown) => normalizeText(typeof v === "string" ? v : "").split(" ").filter(Boolean);
  const given = words(input.full_name), known = words(patient.full_name);
  const sameName = given.every((w) => known.includes(w)) || known.every((w) => given.includes(w));
  const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
  const doc = digits(input.document);
  return (!given.length || sameName) && (!doc || doc === digits(patient.id_number));
}

/** Pacientes y próximas citas de este número, con los identificadores que piden las herramientas. */
export async function patientContext(c: Ctx) {
  const list = await patients(c);
  const appts = await upcoming(c);
  return {
    registered: list.length > 0,
    patients: list.map((p) => {
      const toGuardian = !p.phone && !!p.guardian_name;
      return {
        patient_id: p.id, name: fullName(p.full_name), ...(toGuardian ? { writes_guardian: fullName(p.guardian_name) } : { sex: p.sex }),
        document: maskDocument(p.id_number, p.id_type),
        appointments: appts.filter((a) => a.patient_id === p.id).map((a) => ({
          appointment_id: a.id, status: a.status, ...slot(new Date(a.starts_at)),
          ...(a.branch_name ? { branch_id: a.branch_id, branch_name: a.branch_name, branch_address: a.branch_address } : {}),
        })),
      };
    }),
  };
}

/** La cita tiene que ser de un paciente de ESTE número y estar en pie. */
async function ownAppointment(c: Ctx, id: unknown) {
  const list = await upcoming(c);
  const appt = list.find((a) => a.id === id);
  if (!appt) {
    const valid = list.map((a) => ({ appointment_id: a.id, ...slot(new Date(a.starts_at)) }));
    throw new ToolError(`cita_no_encontrada: use un appointment_id de esta lista: ${JSON.stringify(valid)}`);
  }
  const patient = (await patients(c)).find((p) => p.id === appt.patient_id)!;
  return { appt, patient, startsAt: new Date(appt.starts_at) };
}

const audit = (c: Ctx, id: string, detail: string) => c.q(
  `insert into audit_log (clinic_id, user_id, action, entity, entity_id, detail)
   select clinic_id, created_by, 'cita_estado', 'appointment', id, $3 from appointments where id=$1 and clinic_id=$2`,
  [id, c.clinicId, detail]);

/** Ejecuta una herramienta. `c.q` debe venir de una transacción con el candado del consultorio. */
export async function runTool(c: Ctx, state: TurnState, name: string, input: Input): Promise<unknown> {
  switch (name) {
    case "get_patient_context":
      return patientContext(c);
    case "get_clinic_info": {
      const [r] = await c.q<{ name: string; address: string | null; phone: string | null; knowledge: string | null }>(
        "select k.name, k.address, k.phone, w.ai_knowledge_base as knowledge from clinics k left join wa_sessions w on w.clinic_id=k.id where k.id=$1", [c.clinicId]);
      const branches = await listActiveBranches(c.q, c.clinicId);
      return { name: r?.name, address: r?.address || null, phone: r?.phone || null, knowledge_base: r?.knowledge || "", ...(branches.length ? { branches } : {}) };
    }
    case "check_available_slots": {
      const from = input.date_from === undefined ? null : day(c, input.date_from);
      const to = input.date_to === undefined ? from : day(c, input.date_to);
      let a: Agenda;
      const moving = input.exclude_appointment_id ?? input.appointment_id;
      let current: number | undefined;
      if (moving !== undefined) {
        const { appt, startsAt } = await ownAppointment(c, moving);
        current = startsAt.getTime();
        a = await apptAgenda(c, (await loadAppt(c, appt.id))!, horizon(c, to));
      } else {
        const list = await patients(c);
        a = await bookingAgenda(c, list.length === 1 ? list[0].id : null, to);
        const appt = state.rescheduling ? (await upcoming(c)).find((x) => x.id === state.rescheduling) : undefined;
        if (appt) current = new Date(appt.starts_at).getTime();
      }
      let times: number[] = [];
      if (from) {
        for (let d = from, i = 0; d <= to! && i < SEARCH_DAYS && times.length < MAX_SLOTS; d = addDays(d, 1), i++) {
          const free = daySlots(d, a).filter((t) => t !== current);
          // Un solo día: repartidos entre mañana y tarde.
          const morning = free.filter((t) => Number(slot(t).time.slice(0, 2)) < 12), later = free.filter((t) => !morning.includes(t));
          const pick = from === to ? [...morning.slice(0, 3), ...later.slice(0, 2), ...morning.slice(3), ...later.slice(2)] : free;
          times.push(...pick.slice(0, MAX_SLOTS - times.length).sort((x, y) => x - y));
        }
      }
      const requested = times.length > 0;
      if (!times.length) times = nearest(a, from ? addDays(to!, 1) : dayKey(c.now), MAX_SLOTS + 1).filter((t) => t !== current).slice(0, MAX_SLOTS);
      state.offered = times.map(slot);
      return { requested_dates_available: from ? requested : undefined, slots: state.offered };
    }
    case "confirm_appointment": {
      const { appt, patient, startsAt } = await ownAppointment(c, input.appointment_id);
      if (appt.status === "Pendiente" && !c.dry) {
        await c.q("update appointments set status='Confirmada', updated_at=now() where id=$1 and clinic_id=$2 and status='Pendiente'", [appt.id, c.clinicId]);
        await audit(c, appt.id, "Confirmada por el paciente (WhatsApp Web)");
        await c.q("update wa_outbound set status='skipped' where clinic_id=$1 and appointment_id=$2 and kind='ask_cancel' and status='queued'", [c.clinicId, appt.id]);
        await c.q("update wa_inbound set needs_review=false where clinic_id=$1 and appointment_id=$2 and action='ask_cancel'", [c.clinicId, appt.id]);
      }
      state.appointmentId = appt.id;
      state.receipts.push(await receipt(c, "ack_confirm", patient, startsAt, branchOf(appt)));
      return { ok: true };
    }
    case "book_appointment": {
      const at = start(c, input);
      if ((await c.q("select 1 from wa_optout where phone=$1", [c.phone])).length) throw new ToolError("numero_con_baja: escale a recepción");
      const list = await patients(c);
      let patient = list.find((p) => p.id === input.patient_id);
      let draft: { draft_name: string; draft_doc: string } | null = null;
      if (!patient) {
        // Un solo paciente en el número: un patient_id mal copiado no impide agendarle. Otra persona sí.
        if (list.length === 1 && samePerson(list[0], input)) patient = list[0];
        else if (list.length === 1) throw new ToolError("otra_persona: para registrar a otra persona en este número, escale a recepción");
        else if (list.length) throw new ToolError(`indique patient_id: ${JSON.stringify(list.map((p) => ({ patient_id: p.id, name: fullName(p.full_name) })))}`);
        else {
          const fullname = typeof input.full_name === "string" ? parseName(input.full_name) : null;
          const doc = typeof input.document === "string" ? parseDocument(input.document) : null;
          if (!fullname || !doc) throw new ToolError("faltan_datos: nombre y apellido, y cédula o pasaporte válidos");
          if (await docExists(c, doc.number)) throw new ToolError("documento_ya_registrado_con_otro_telefono: escale a recepción");
          draft = { draft_name: fullname, draft_doc: `${doc.type}-${doc.number}` };
        }
      }
      const active = await listActiveBranches(c.q, c.clinicId);
      const branch = chosenBranch(active, input.branch_id) ?? (active.length === 1 ? active[0] : undefined);
      if (!branch && active.length > 1) {
        throw new ToolError(`falta_sede: pregunte amablemente en qué sede prefiere atenderse y envíe su branch_id; sedes activas: ${JSON.stringify(active)}`);
      }
      const a = await bookingAgenda(c, patient?.id ?? null, dayKey(at));
      assertFree(at, a);
      const startsAt = new Date(at).toISOString();
      let patientId = patient?.id ?? null;
      if (draft) {
        if (!c.dry) patientId = await createPatient(c, draft, input.consent_reminders === true);
        const [type, ...number] = draft.draft_doc.split("-");
        patient = { id: patientId ?? "", full_name: draft.draft_name, sex: null, id_type: type, id_number: number.join("-"), guardian_name: null, phone: c.phone };
      }
      state.appointmentId = await insertAppointment(c, patientId, startsAt, new Date(at + a.minutes * 60_000).toISOString(), branch?.id ?? null);
      state.booked = true;
      state.receipts.push(renderBooking("booking_confirmed", { ...(await who(c, patient!)), startsAt, now: c.now, branch }));
      return { ok: true };
    }
    case "reschedule_appointment": {
      const at = start(c, input);
      const { appt, patient, startsAt } = await ownAppointment(c, input.appointment_id);
      // Sin branch_id se conserva la sede de la cita; si no tenía y hay una sola activa, se le asigna.
      const active = await listActiveBranches(c.q, c.clinicId);
      const chosen = input.branch_id === appt.branch_id ? undefined : chosenBranch(active, input.branch_id);
      const kept = active.some((b) => b.id === appt.branch_id);
      // Sede desactivada: pasa a la principal activa. Sin sede y con una sola activa: esa.
      const branch = chosen ?? (!kept && (appt.branch_id || active.length === 1) ? active[0] : undefined);
      const sameTime = at === startsAt.getTime();
      if (sameTime && !chosen) throw new ToolError("mismo_horario: la cita ya está en esa fecha y hora; ofrezca un horario distinto");
      const current = (await loadAppt(c, appt.id))!;
      // Cambiar solo de sede no ocupa un horario nuevo.
      let end = current.ends_at.getTime();
      if (!sameTime) {
        const a = await apptAgenda(c, current, horizon(c, dayKey(at)));
        assertFree(at, a, startsAt.getTime());
        end = at + a.minutes * 60_000;
      }
      if (!c.dry) {
        await moveAppointment(c, current, new Date(at).toISOString(), new Date(end).toISOString());
        if (branch) await c.q("update appointments set branch_id=$3 where id=$1 and clinic_id=$2", [appt.id, c.clinicId, branch.id]);
      }
      if (!sameTime) await offerWaitlist(c, startsAt, current.ends_at);
      state.appointmentId = appt.id;
      state.receipts.push(await receipt(c, "ack_reschedule_done", patient, new Date(at), branch ?? (kept ? branchOf(appt) : undefined)));
      return { ok: true };
    }
    case "cancel_appointment": {
      if (input.confirmed_by_patient !== true || !state.askedCancel) {
        throw new ToolError("falta_confirmacion: pregunte primero si desea cancelar la cita (indique día y hora) y espere su respuesta");
      }
      const { appt, patient, startsAt } = await ownAppointment(c, input.appointment_id);
      const [full] = await c.q<{ ends_at: Date }>("select ends_at from appointments where id=$1 and clinic_id=$2 for update", [appt.id, c.clinicId]);
      if (!c.dry) {
        await c.q("update appointments set status='Cancelada', cancel_reason='Cancelada por el paciente (WhatsApp Web)', updated_at=now() where id=$1 and clinic_id=$2", [appt.id, c.clinicId]);
        await audit(c, appt.id, "Cancelada por el paciente (WhatsApp Web)");
        await c.q("update wa_outbound set status='skipped' where clinic_id=$1 and appointment_id=$2 and status='queued'", [c.clinicId, appt.id]);
        await c.q("update wa_inbound set needs_review=false where clinic_id=$1 and appointment_id=$2 and action='ask_cancel'", [c.clinicId, appt.id]);
        await closeOffers(c.q, c.clinicId, c.phone);
      }
      await offerWaitlist(c, startsAt, new Date(full.ends_at));
      state.appointmentId = appt.id;
      state.receipts.push(await receipt(c, "ack_cancel", patient, startsAt));
      return { ok: true };
    }
    case "join_waitlist": {
      const date = day(c, input.date);
      const list = await patients(c);
      const patientId = list.find((p) => p.id === input.patient_id)?.id ?? (list.length === 1 ? list[0].id : null);
      const already = await c.q("select 1 from wa_waitlist where clinic_id=$1 and phone=$2 and desired_date=$3 and simulated=$4 and status in ('waiting','offered')", [c.clinicId, c.phone, date, c.dry]);
      if (!already.length) {
        await c.q(
          `insert into wa_waitlist (id, clinic_id, patient_id, phone, desired_date, simulated, created_at, updated_at)
           values ($1,$2,$3,$4,$5,$6,clock_timestamp(),clock_timestamp())`,
          [randomUUID(), c.clinicId, patientId, c.phone, date, c.dry]);
      }
      state.done.push(renderBooking("waitlist_joined", { date, clinic: await clinicName(c), now: c.now }));
      return { ok: true };
    }
    case "escalate_to_reception":
      state.escalated = true;
      return { ok: true, note: "Recepción quedó avisada. Dígale al paciente que le responderán por este medio." };
    default:
      throw new ToolError("herramienta_desconocida");
  }
}
