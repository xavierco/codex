// Fase 4: agendamiento entrante y lista de espera (0 % IA). Todo corre dentro de la transacción con el candado de agenda
// del consultorio (el mismo del panel): por eso no puede haber doble reserva.
import { randomUUID } from "node:crypto";
import { addDays, dayKey, daySlots, instant, overlaps, proposeSlots, SEARCH_DAYS, taken, withinHours, type Agenda, type Hours, type Slot } from "./availability.js";
import { listActiveBranches, type Branch } from "./branches.js";
import { BOOKING_KINDS, type BookingKind, type BookingPayload } from "./booking-messages.js";
import type { BookingReply } from "./booking.js";
import type { Choice } from "./choice.js";
import { fullName } from "./mask.js";
import { normalizeText } from "./parser.js";
import { closeOffers, requeue, startOffer, type Ctx, type Q } from "./reschedule.js";

export const SESSION_TTL_MS = 2 * 3_600_000;
export const WAIT_OFFER_TTL_MS = 45 * 60_000;
/** Cuánto puede esperar en cola un mensaje de la conversación (p. ej. de noche, hasta que abra la ventana). */
const MESSAGE_TTL_MS = 14 * 3_600_000;
const MINUTES = 30;
const MAX_OPTIONS = 3;
const BUSY = ["Pendiente", "Confirmada", "En camino", "En sala", "Atendida"];
const ACTIVE = ["need_name", "need_doc", "need_consent", "choose_slot", "choose_branch"];
const OPEN = ["Pendiente", "Confirmada", "En camino"];
const QUESTIONS = ["booking_slots", "booking_ask_name", "booking_ask_doc", "booking_ask_consent", "booking_ask_branch"];
const BY_PATIENT = "por el paciente (WhatsApp Web)";
const iso = (t: number | Date) => new Date(t).toISOString();

export type Outcome = { action: string; review: boolean; appointmentId?: string | null };
type Session = {
  id: string; patient_id: string | null; step: string; draft_name: string | null; draft_doc: string | null;
  requested_date: string | null; slots: Slot[]; waitlist_offered_date: string | null; misses: number; updated_at: Date; expires_at: Date;
  picked: Picked | null; appointment_id: string | null;
};
/** Mientras se pregunta la sede: `ids` en el orden numerado; `slot` al agendar; `reschedule` si además pidió otra fecha. */
type Picked = { ids: string[]; slot?: { starts_at: string; ends_at: string }; waitlistId?: string; reschedule?: { date: string | null } };
type Patient = { id: string; sex: string | null; whatsapp_opt_in: boolean | null };
type WaitRow = { id: string; patient_id: string | null; phone: string; status: string; starts_at: Date; ends_at: Date; offer_expires_at: Date; updated_at: Date; desired_date: string };

const tag = (c: Ctx, action: string) => (c.dry ? `sim_${action}` : action);

export async function findSession(c: Ctx): Promise<Session | null> {
  const [s] = await c.q<Session>(
    `select id, patient_id, step, draft_name, draft_doc, requested_date::text as requested_date, slots,
       waitlist_offered_date::text as waitlist_offered_date, misses, updated_at, expires_at, picked, appointment_id
     from wa_booking_sessions where clinic_id=$1 and phone=$2 and simulated=$3 and step = any($4) for update`,
    [c.clinicId, c.phone, c.dry, ACTIVE],
  );
  if (!s) return null;
  if (new Date(s.expires_at) > c.now) return s;
  await closeSession(c.q, s.id, "expired");
  return null;
}

async function closeSession(q: Q, id: string, step: "completed" | "canceled" | "expired", keepDraft = false) {
  await q(
    `update wa_booking_sessions set step=$2, draft_name=case when $3 then draft_name end, draft_doc=case when $3 then draft_doc end,
       updated_at=clock_timestamp() where id=$1`,
    [id, step, keepDraft],
  );
}

const patch = (c: Ctx, id: string, set: Record<string, unknown>) => {
  const keys = Object.keys(set);
  return c.q(
    `update wa_booking_sessions set ${keys.map((k, i) => `${k}=$${i + 3}`).join(", ")}, expires_at=$2, updated_at=clock_timestamp() where id=$1`,
    [id, iso(c.now.getTime() + SESSION_TTL_MS), ...keys.map((k) => set[k])],
  );
};

export async function newSession(c: Ctx, step: string, patientId: string | null, date: string | null): Promise<string> {
  // Una sesión abierta del otro modo (prueba/real) o vencida no debe chocar con la nueva.
  await c.q("update wa_booking_sessions set step='expired', draft_name=null, draft_doc=null, updated_at=clock_timestamp() where clinic_id=$1 and phone=$2 and step = any($3)", [c.clinicId, c.phone, ACTIVE]);
  const id = randomUUID();
  await c.q(
    `insert into wa_booking_sessions (id, clinic_id, phone, patient_id, step, requested_date, simulated, expires_at, created_at, updated_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp(),clock_timestamp())`,
    [id, c.clinicId, c.phone, patientId, step, date, c.dry, iso(c.now.getTime() + SESSION_TTL_MS)],
  );
  return id;
}

/** Encola un mensaje de la conversación. Sale por la cola de siempre (ventana, topes, pausas, modo prueba, BAJA). */
export async function say(c: Ctx, kind: BookingKind, payload: BookingPayload, o: { patientId?: string | null; appointmentId?: string | null; phone?: string } = {}) {
  const phone = o.phone ?? c.phone;
  // Lo que aún no salió queda reemplazado; los comprobantes nunca se descartan.
  await c.q(
    "update wa_outbound set status='skipped' where clinic_id=$1 and to_phone=$2 and status='queued' and kind = any($3)",
    [c.clinicId, phone, QUESTIONS],
  );
  const rows = await c.q(
    `insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, transport, payload)
     select $1,$2,$3,$4,$5,$6,$7,$8,'baileys',$9::jsonb where not exists (select 1 from wa_optout x where x.phone=$10)
     returning id`,
    [randomUUID(), c.clinicId, o.appointmentId ?? null, o.patientId ?? null, kind, phone,
      payload.startsAt ?? iso(c.now.getTime() + MESSAGE_TTL_MS), `wa_web_${kind}`, JSON.stringify(payload), phone],
  );
  return rows.length > 0;
}

/** Médicos activos además del dueño (que es `null`). Vacío = consultorio de un solo odontólogo. */
const extraDoctors = async (c: Ctx) =>
  (await c.q<{ id: string }>("select id from doctors where clinic_id=$1 and active order by created_at, id", [c.clinicId])).map((d) => d.id);

export async function agenda(c: Ctx, patientId: string | null, from: string | null): Promise<Agenda> {
  const today = dayKey(c.now);
  const until = addDays(from && from > today ? from : today, SEARCH_DAYS + 2);
  const [clinic] = await c.q<{ hours: Hours | null }>("select hours from clinics where id=$1", [c.clinicId]);
  const rows = await c.q<{ starts_at: Date; ends_at: Date; patient_id: string; doctor_id: string | null }>(
    `select starts_at, ends_at, patient_id, doctor_id from appointments
     where clinic_id=$1 and status = any($2) and ends_at > $3::timestamptz and starts_at < $4::timestamptz`,
    [c.clinicId, BUSY, iso(c.now), iso(instant(until, "00:00"))],
  );
  const range = (r: { starts_at: Date; ends_at: Date }) => ({ start: new Date(r.starts_at).getTime(), end: new Date(r.ends_at).getTime() });
  const extra = await extraDoctors(c);
  return {
    hours: clinic?.hours?.days?.length ? clinic.hours : null,
    busy: rows.filter((r) => !extra.length || r.patient_id === patientId).map(range),
    ...(extra.length ? { doctors: [null, ...extra].map((d) => rows.filter((r) => r.doctor_id === d).map(range)) } : {}),
    minutes: MINUTES, now: c.now, currentStart: new Date(0),
  };
}

/** ¿Sigue libre ese rato? Vale aunque la cita liberada no caiga en la rejilla de media hora. */
async function stillFree(c: Ctx, patientId: string | null, start: number, end: number): Promise<boolean> {
  if (start <= c.now.getTime()) return false;
  return !taken(await agenda(c, patientId, dayKey(start)), start, end);
}

/** Médico libre para la cita nueva: el de la última cita del paciente si puede; si no, el dueño o el siguiente. */
async function freeDoctor(c: Ctx, patientId: string | null, start: number, end: number): Promise<string | null> {
  const extra = await extraDoctors(c);
  if (!extra.length) return null;
  const { doctors } = await agenda(c, patientId, dayKey(start));
  const free = [null, ...extra].filter((_, i) => !overlaps(doctors![i], start, end));
  if (!free.length) throw new Error("sin_medico_libre");
  const [last] = await c.q<{ doctor_id: string | null }>(
    "select doctor_id from appointments where clinic_id=$1 and patient_id=$2 and status = any($3) order by starts_at desc limit 1",
    [c.clinicId, patientId, BUSY],
  );
  return last && free.includes(last.doctor_id) ? last.doctor_id : free[0];
}

/** Calcula las opciones, las guarda en la sesión y las envía. */
export async function offerSlots(
  c: Ctx, sessionId: string, patientId: string | null, requested: string | null,
  o: { greet?: boolean; taken?: boolean; registered?: boolean; kind?: "booking_slots" | "waitlist_taken" } = {},
): Promise<Outcome> {
  const a = await agenda(c, patientId, requested);
  const { context, slots } = proposeSlots(a, requested, MAX_OPTIONS);
  if (!slots.length) {
    await closeSession(c.q, sessionId, "canceled");
    await say(c, o.kind === "waitlist_taken" ? "waitlist_taken" : "booking_canceled", { v: "reception", greet: o.greet }, { patientId });
    return { action: "booking_no_slots", review: true };
  }
  // La lista de espera solo tiene sentido si ese día todavía hay horas que alguien podría liberar.
  let waitlist = context === "date_full" && daySlots(requested!, { ...a, busy: [], doctors: undefined }).length > 0;
  if (waitlist && patientId) {
    const [p] = await c.q<{ whatsapp_opt_in: boolean | null }>("select whatsapp_opt_in from patients where id=$1 and clinic_id=$2", [patientId, c.clinicId]);
    waitlist = p?.whatsapp_opt_in !== false;
  }
  await patch(c, sessionId, {
    step: "choose_slot", picked: null, appointment_id: null, slots: JSON.stringify(slots), requested_date: requested, waitlist_offered_date: waitlist ? requested : null, misses: 0,
  });
  const v = o.taken ? "taken" : context === "date" ? "day" : context === "date_full" ? "full" : "near";
  await say(c, o.kind ?? "booking_slots", { v, greet: o.greet, registered: o.registered, date: requested, slots, waitlist, sessionId }, { patientId });
  return { action: tag(c, "booking_offered"), review: false };
}

/** El saludo de esta conversación quedó en cola sin salir (p. ej. lo reemplaza un mensaje más nuevo). */
async function greetingPending(c: Ctx, sessionId: string): Promise<boolean> {
  const [r] = await c.q<{ pending: boolean | null }>(
    `select not bool_or(status in ('sending','sent','delivered','read') or ($4::boolean and status='skipped' and error_code is not distinct from 'dry_run')) as pending
     from wa_outbound where clinic_id=$1 and to_phone=$2 and payload->>'sessionId'=$3 and payload->>'greet'='true'`,
    [c.clinicId, c.phone, sessionId, c.dry],
  );
  return r?.pending === true;
}

/** Después de la última oferta se le escribió por otra gestión (recordatorio, confirmación…): la conversación cambió. */
async function otherTopicSince(c: Ctx, since: Date): Promise<boolean> {
  return (await c.q(
    `select 1 from wa_outbound where clinic_id=$1 and to_phone=$2 and kind <> all($3) and created_at > $4::timestamptz
       and (status in ('sending','sent','delivered','read') or ($5::boolean and status='skipped' and error_code='dry_run')) limit 1`,
    [c.clinicId, c.phone, [...BOOKING_KINDS], iso(new Date(since)), c.dry],
  )).length > 0;
}

/** Primer mensaje de un pedido de cita. */
export async function startBooking(c: Ctx, b: BookingReply, greet = true): Promise<Outcome> {
  if ((await c.q("select 1 from wa_optout where phone=$1", [c.phone])).length) return { action: "booking_optout", review: true };
  const found = await c.q<Patient>(
    `select id, sex, whatsapp_opt_in from patients
     where clinic_id=$1 and right(regexp_replace(coalesce(nullif(phone,''), guardian_phone, ''),'\\D','','g'),10)=right($2,10) limit 2`,
    [c.clinicId, c.phone],
  );
  if (found.length > 1) {
    // No se adivina cuál. Se avisa una sola vez.
    const told = await c.q(
      "select 1 from wa_outbound where clinic_id=$1 and to_phone=$2 and kind='booking_canceled' and payload->>'v'='reception' and created_at > $3::timestamptz",
      [c.clinicId, c.phone, iso(c.now.getTime() - SESSION_TTL_MS)],
    );
    if (!told.length) await say(c, "booking_canceled", { v: "reception", greet });
    return { action: "booking_shared", review: true };
  }
  const patient = found[0];
  if (!patient) {
    const sessionId = await newSession(c, "need_name", null, b.date);
    await say(c, "booking_ask_name", { greet, sessionId });
    return { action: tag(c, "booking_started"), review: false };
  }
  const sessionId = await newSession(c, "choose_slot", patient.id, b.date);
  return offerSlots(c, sessionId, patient.id, b.date, { greet });
}

/** Usuario que figura como autor de lo que crea el asistente (la auditoría lo exige). */
async function author(c: Ctx): Promise<string> {
  const [u] = await c.q<{ id: string }>("select id from users where clinic_id=$1 order by active desc, created_at, id limit 1", [c.clinicId]);
  if (!u) throw new Error("consultorio sin usuarios");
  return u.id;
}
const audit = (c: Ctx, userId: string, action: string, entity: string, id: string, detail: string) =>
  c.q("insert into audit_log (clinic_id, user_id, action, entity, entity_id, detail) values ($1,$2,$3,$4,$5,$6)", [c.clinicId, userId, action, entity, id, detail]);

const splitDoc = (doc: string) => ({ type: doc.slice(0, 1), number: doc.slice(2) });
export const docExists = async (c: Ctx, number: string) =>
  (await c.q("select 1 from patients where clinic_id=$1 and upper(regexp_replace(coalesce(id_number,''),'[^A-Za-z0-9]','','g'))=$2 limit 1", [c.clinicId, number])).length > 0;

export async function createPatient(c: Ctx, s: Pick<Session, "draft_name" | "draft_doc">, consent: boolean): Promise<string> {
  const id = `pac-${randomUUID()}`;
  const user = await author(c);
  const doc = splitDoc(s.draft_doc!);
  await c.q(
    `insert into patients (id, clinic_id, full_name, id_type, id_number, phone, whatsapp_opt_in, provisional, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,true,$8)`,
    [id, c.clinicId, fullName(s.draft_name), doc.type, doc.number, `+${c.phone}`, consent, user],
  );
  await audit(c, user, "paciente_creado", "patient", id, `Registrado ${BY_PATIENT}`);
  return id;
}

/** Escribe la cita (ya verificada libre). En modo prueba no toca la agenda y devuelve null. */
/** Sin `branchId` y con una sola sede activa, la cita queda en esa. */
export async function insertAppointment(c: Ctx, patientId: string | null, start: string, end: string, branchId: string | null = null): Promise<string | null> {
  if (c.dry) return null;
  const id = `cita-${randomUUID()}`;
  const user = await author(c);
  const doctorId = await freeDoctor(c, patientId, Date.parse(start), Date.parse(end));
  await c.q(
    `insert into appointments (id, clinic_id, patient_id, starts_at, ends_at, reason, status, created_by, branch_id, doctor_id)
     values ($1,$2,$3,$4,$5,'Solicitada por WhatsApp','Confirmada',$6,
       coalesce($7::text, (select min(id) from clinic_branches where clinic_id=$2 and is_active having count(*)=1)),$8)`,
    [id, c.clinicId, patientId, start, end, user, branchId, doctorId],
  );
  await audit(c, user, "cita_creada", "appointment", id, `Agendada ${BY_PATIENT}`);
  await c.q("update wa_waitlist set status='canceled', updated_at=clock_timestamp() where clinic_id=$1 and patient_id=$2 and desired_date=$3 and status='waiting'",
    [c.clinicId, patientId, dayKey(Date.parse(start))]);
  return id;
}

/** Crea la cita y encola el comprobante. */
async function book(c: Ctx, patientId: string | null, start: string, end: string, sessionId?: string, branchId: string | null = null): Promise<string | null> {
  const id = await insertAppointment(c, patientId, start, end, branchId);
  await say(c, "booking_confirmed", { startsAt: start, sessionId, ...(c.dry && branchId ? { branchId } : {}) }, { patientId, appointmentId: id });
  return id;
}

// ───────── Sede (solo con dos o más activas) ─────────

/** Guarda lo elegido y pregunta la sede con la lista numerada. */
async function askBranch(c: Ctx, sessionId: string, patientId: string | null, branches: Branch[], picked: Omit<Picked, "ids">, v?: "change" | "retry", misses = 0) {
  await patch(c, sessionId, {
    step: "choose_branch", picked: JSON.stringify({ ...picked, ids: branches.map((b) => b.id) }), misses,
  });
  await say(c, "booking_ask_branch", { v, sessionId, branches: branches.map(({ name, address }) => ({ name, address })) }, { patientId });
}

/** La cita a la que se le puede cambiar la sede: la próxima, de un solo paciente y con 2+ sedes activas. */
export async function branchChangeTarget(c: Ctx): Promise<{ id: string; patient_id: string } | null> {
  if ((await listActiveBranches(c.q, c.clinicId)).length < 2) return null;
  const found = await c.q<{ id: string; patient_id: string }>(
    `select a.id, a.patient_id from appointments a join patients p on p.id=a.patient_id and p.clinic_id=a.clinic_id
     where a.clinic_id=$1 and right(regexp_replace(coalesce(nullif(p.phone,''), p.guardian_phone, ''),'\\D','','g'),10)=right($2,10)
       and a.status = any($3) and a.starts_at > $4::timestamptz and p.whatsapp_opt_in = true
       and not exists (select 1 from wa_optout x where x.phone=$2)
     order by a.starts_at, a.id`,
    [c.clinicId, c.phone, OPEN, iso(c.now)],
  );
  return found.length && found.every((a) => a.patient_id === found[0].patient_id) ? found[0] : null;
}

export async function askBranchChange(c: Ctx, target: { id: string; patient_id: string }, reschedule?: { date: string | null }): Promise<Outcome> {
  await closeOffers(c.q, c.clinicId, c.phone);
  const sessionId = await newSession(c, "choose_branch", target.patient_id, null);
  await patch(c, sessionId, { appointment_id: target.id });
  await askBranch(c, sessionId, target.patient_id, await listActiveBranches(c.q, c.clinicId), { reschedule }, "change");
  return { action: tag(c, "branch_asked"), review: false, appointmentId: target.id };
}

/** El número de la lista, o el nombre de una sola de las sedes. */
function pickedBranch(ids: string[], active: Branch[], said: string, choice: Choice | null): Branch | undefined {
  if (choice?.type === "option") return active.find((b) => b.id === ids[choice.n - 1]);
  const text = ` ${said} `;
  const named = active.filter((b) => {
    const name = normalizeText(b.name).replace(/^sede /, "");
    return !!name && text.includes(` ${name} `);
  });
  return named.length === 1 ? named[0] : undefined;
}

async function answerBranch(c: Ctx, s: Session, b: BookingReply, choice: Choice | null): Promise<Outcome> {
  const { ids, slot, waitlistId, reschedule } = s.picked!;
  const active = await listActiveBranches(c.q, c.clinicId);
  // Se desactivaron sedes entretanto: con una sola ya no hay nada que preguntar.
  const branch = active.length === 1 ? active[0] : pickedBranch(ids, active, b.said, choice);
  if (choice?.type === "option") {
    const seen = await c.q(
      `select 1 from wa_outbound where clinic_id=$1 and to_phone=$2 and payload->>'sessionId'=$3 and kind='booking_ask_branch'
         and (status in ('sending','sent','delivered','read') or ($4::boolean and status='skipped' and error_code='dry_run'))`,
      [c.clinicId, c.phone, s.id, c.dry],
    );
    if (!seen.length) return { action: "booking_unseen", review: true };
  }
  if (!branch) {
    const date = choice?.type === "date" ? choice.date : b.request ? b.date : null;
    if (slot && (date || b.request)) return offerSlots(c, s.id, s.patient_id, date ?? s.requested_date, { greet: b.request && b.salutes });
    if (b.courtesy) return { action: "booking_courtesy", review: false };
    if (s.misses >= 2 || !active.length) {
      await closeSession(c.q, s.id, "canceled");
      await say(c, "booking_canceled", { v: "reception", sessionId: s.id }, { patientId: s.patient_id });
      return { action: "booking_unrecognized", review: true };
    }
    await askBranch(c, s.id, s.patient_id, active, { slot, waitlistId, reschedule }, "retry", s.misses + 1);
    return { action: tag(c, "booking_retry"), review: false };
  }

  if (s.appointment_id) {
    await closeSession(c.q, s.id, "completed");
    const [appt] = await c.q<{ starts_at: Date }>(
      "select starts_at from appointments where id=$1 and clinic_id=$2 and status = any($3) and starts_at > $4::timestamptz",
      [s.appointment_id, c.clinicId, OPEN, iso(c.now)],
    );
    if (!appt) return { action: "offer_stale", review: true };
    if (!c.dry) {
      await c.q("update appointments set branch_id=$3, updated_at=now() where id=$1 and clinic_id=$2", [s.appointment_id, c.clinicId, branch.id]);
      await audit(c, await author(c), "cita_sede", "appointment", s.appointment_id, `Sede cambiada ${BY_PATIENT}`);
    }
    await say(c, "booking_confirmed", { v: "change", startsAt: iso(new Date(appt.starts_at)), sessionId: s.id, branchId: branch.id }, { patientId: s.patient_id });
    const offered = !reschedule || (await startOffer(c, s.appointment_id, reschedule.date));
    return { action: tag(c, "branch_changed"), review: !offered, appointmentId: s.appointment_id };
  }

  // En modo prueba la cita «cancelada» de la lista de espera sigue en la agenda.
  if (!(waitlistId && c.dry) && !(await stillFree(c, s.patient_id, Date.parse(slot!.starts_at), Date.parse(slot!.ends_at)))) {
    return offerSlots(c, s.id, s.patient_id, null, { taken: true });
  }
  if (waitlistId) await setWait(c, waitlistId, "booked");
  const isNew = (await c.q("select 1 from patients where id=$1 and provisional", [s.patient_id])).length > 0;
  await closeSession(c.q, s.id, "completed", c.dry);
  const appointmentId = await book(c, s.patient_id, slot!.starts_at, slot!.ends_at, s.id, branch.id);
  return { action: tag(c, waitlistId ? "waitlist_booked" : "booked_wa"), review: !waitlistId && isNew, appointmentId };
}

/**
 * Respuesta dentro de una sesión abierta. Null = no es asunto de la sesión (sigue el flujo de recordatorios).
 */
export async function answerSession(c: Ctx, s: Session, b: BookingReply, choice: Choice | null): Promise<Outcome> {
  if (b.stop || choice?.type === "keep") {
    // En «autoriza recordatorios», un NO es la respuesta, no abandonar.
    if (!(s.step === "need_consent" && b.consent === "no")) {
      await closeSession(c.q, s.id, "canceled");
      // Desistir de cambiar de sede no cancela ni descarta la cita.
      if (s.appointment_id) await requeue(c, "ack_reschedule_keep", s.appointment_id, s.patient_id!);
      else await say(c, "booking_canceled", { v: "closed", sessionId: s.id }, { patientId: s.patient_id });
      return { action: tag(c, "booking_closed"), review: false };
    }
  }

  if (s.step === "choose_branch") return answerBranch(c, s, b, choice);

  if (s.step !== "choose_slot") {
    if (b.courtesy) return { action: "booking_courtesy", review: false };
    const miss = async (kind: BookingKind): Promise<Outcome> => {
      // Dos intentos y pasa a una persona: nunca un bucle.
      if (s.misses >= 2) {
        await closeSession(c.q, s.id, "canceled");
        await say(c, "booking_canceled", { v: "reception", sessionId: s.id });
        return { action: "booking_unrecognized", review: true };
      }
      await patch(c, s.id, { misses: s.misses + 1, ...(b.request && b.date ? { requested_date: b.date } : {}) });
      await say(c, kind, { v: "retry", sessionId: s.id });
      return { action: tag(c, "booking_retry"), review: false };
    };
    if (s.step === "need_name") {
      if (!b.name || b.request) return miss("booking_ask_name");
      await patch(c, s.id, { step: "need_doc", draft_name: b.name, misses: 0 });
      await say(c, "booking_ask_doc", { sessionId: s.id });
      return { action: tag(c, "booking_data"), review: false };
    }
    if (s.step === "need_doc") {
      if (!b.doc) return miss("booking_ask_doc");
      // El documento ya está registrado con otro teléfono: no se duplica ni se vincula solo; lo ve recepción.
      if (await docExists(c, b.doc.number)) {
        await closeSession(c.q, s.id, "canceled");
        await say(c, "booking_canceled", { v: "reception", sessionId: s.id });
        return { action: "booking_duplicate_doc", review: true };
      }
      await patch(c, s.id, { step: "need_consent", draft_doc: `${b.doc.type}-${b.doc.number}`, misses: 0 });
      await say(c, "booking_ask_consent", { sessionId: s.id });
      return { action: tag(c, "booking_data"), review: false };
    }
    if (!b.consent) return miss("booking_ask_consent");
    if (await docExists(c, splitDoc(s.draft_doc!).number)) {
      await closeSession(c.q, s.id, "canceled");
      await say(c, "booking_canceled", { v: "reception", sessionId: s.id });
      return { action: "booking_duplicate_doc", review: true };
    }
    const consent = b.consent === "yes";
    const patientId = c.dry ? null : await createPatient(c, s, consent);
    if (patientId) await patch(c, s.id, { patient_id: patientId });
    if (!consent) {
      await closeSession(c.q, s.id, "canceled", c.dry);
      await say(c, "booking_canceled", { v: "no_consent", sessionId: s.id }, { patientId });
      return { action: tag(c, "booking_no_consent"), review: true };
    }
    return offerSlots(c, s.id, patientId, s.requested_date, { registered: true });
  }

  const wantsWait = !!s.waitlist_offered_date && (b.wait || (choice?.type === "option" && choice.n === 4 && s.slots.length === MAX_OPTIONS));
  if (wantsWait || choice?.type === "option") {
    // Un número solo vale si la lista llegó a salir.
    const seen = await c.q(
      `select 1 from wa_outbound where clinic_id=$1 and to_phone=$2 and payload->>'sessionId'=$3 and kind in ('booking_slots','waitlist_taken')
         and (status in ('sending','sent','delivered','read') or ($4::boolean and status='skipped' and error_code='dry_run'))`,
      [c.clinicId, c.phone, s.id, c.dry],
    );
    if (!seen.length) return { action: "booking_unseen", review: true };
  }
  if (wantsWait) {
    const date = s.waitlist_offered_date!;
    const already = await c.q("select 1 from wa_waitlist where clinic_id=$1 and phone=$2 and desired_date=$3 and simulated=$4 and status in ('waiting','offered')", [c.clinicId, c.phone, date, c.dry]);
    if (!already.length) {
      await c.q(
        `insert into wa_waitlist (id, clinic_id, patient_id, phone, desired_date, simulated, created_at, updated_at)
         values ($1,$2,$3,$4,$5,$6,clock_timestamp(),clock_timestamp())`,
        [randomUUID(), c.clinicId, s.patient_id, c.phone, date, c.dry],
      );
    }
    await closeSession(c.q, s.id, "completed");
    await say(c, "waitlist_joined", { date, sessionId: s.id }, { patientId: s.patient_id });
    return { action: tag(c, "waitlist_joined"), review: false };
  }
  if (choice?.type === "option") {
    const slot = s.slots.find((x) => x.idx === choice.n);
    if (!slot) return { action: "booking_unrecognized", review: true };
    if (!(await stillFree(c, s.patient_id, Date.parse(slot.starts_at), Date.parse(slot.ends_at)))) {
      return offerSlots(c, s.id, s.patient_id, null, { taken: true });
    }
    const branches = await listActiveBranches(c.q, c.clinicId);
    if (branches.length > 1) {
      await askBranch(c, s.id, s.patient_id, branches, { slot: { starts_at: slot.starts_at, ends_at: slot.ends_at } });
      return { action: tag(c, "booking_data"), review: false };
    }
    const isNew = (await c.q("select 1 from patients where id=$1 and provisional", [s.patient_id])).length > 0;
    await closeSession(c.q, s.id, "completed", c.dry);
    const appointmentId = await book(c, s.patient_id, slot.starts_at, slot.ends_at, s.id);
    return { action: tag(c, "booked_wa"), review: isNew, appointmentId };
  }
  const date = choice?.type === "date" ? choice.date : b.request ? b.date : null;
  if (date || b.request) {
    // Solo pedir otro día es repregunta. Volver a pedir cita (saludando o sin decir día), o pedirla después de otra
    // gestión, es un inicio aunque la sesión anterior siga abierta.
    const restart = b.request && (b.salutes || !date || (await otherTopicSince(c, s.updated_at)));
    const greet = restart || (await greetingPending(c, s.id));
    return offerSlots(c, s.id, s.patient_id, date ?? s.requested_date, { greet });
  }
  if (b.courtesy) return { action: "booking_courtesy", review: false };
  return { action: "booking_unrecognized", review: true };
}

// ───────── Lista de espera ─────────

/** Ofrece el rato liberado al más antiguo de la fila. Nunca a dos personas a la vez. */
export async function offerWaitlist(c: Ctx, start: Date, end: Date): Promise<boolean> {
  if (start.getTime() - c.now.getTime() <= 3_600_000) return false;
  const busyOffer = await c.q("select 1 from wa_waitlist where clinic_id=$1 and status='offered' and simulated=$2 and offered_starts_at=$3", [c.clinicId, c.dry, iso(start)]);
  if (busyOffer.length) return false;
  const endAt = Math.min(end.getTime(), start.getTime() + MINUTES * 60_000);
  // En modo prueba la cita «cancelada» sigue en la agenda: no se comprueba que esté libre.
  if (!c.dry && !(await stillFree(c, null, start.getTime(), endAt))) return false;
  const [next] = await c.q<{ id: string; phone: string; patient_id: string | null }>(
    `select w.id, w.phone, w.patient_id from wa_waitlist w
     where w.clinic_id=$1 and w.desired_date=$2 and w.status='waiting' and w.simulated=$3 and w.phone<>$4
       and not exists (select 1 from wa_optout x where x.phone=w.phone)
       and not exists (select 1 from wa_waitlist o where o.clinic_id=w.clinic_id and o.phone=w.phone and o.status='offered')
       and not exists (select 1 from patients p where p.id=w.patient_id and p.whatsapp_opt_in = false)
     order by w.created_at, w.id limit 1 for update of w`,
    [c.clinicId, dayKey(start), c.dry, c.phone],
  );
  if (!next) return false;
  await c.q(
    "update wa_waitlist set status='offered', offered_starts_at=$2, offered_ends_at=$3, offer_expires_at=$4, updated_at=clock_timestamp() where id=$1",
    [next.id, iso(start), iso(endAt), iso(c.now.getTime() + WAIT_OFFER_TTL_MS)],
  );
  await say(c, "waitlist_offer", { greet: true, startsAt: iso(start), waitlistId: next.id }, { patientId: next.patient_id, phone: next.phone });
  return true;
}

/** Oferta de lista de espera pendiente (o vencida hace poco) de este teléfono. */
export async function findWaitOffer(c: Ctx): Promise<WaitRow | null> {
  const [w] = await c.q<WaitRow>(
    `select id, patient_id, phone, status, offered_starts_at as starts_at, offered_ends_at as ends_at, offer_expires_at, updated_at,
       desired_date::text as desired_date
     from wa_waitlist where clinic_id=$1 and phone=$2 and simulated=$3 and offer_expires_at > $4::timestamptz
       and status in ('offered','expired') order by (status='offered') desc, updated_at desc limit 1 for update`,
    [c.clinicId, c.phone, c.dry, iso(c.now.getTime() - 24 * 3_600_000)],
  );
  return w ?? null;
}

const setWait = (c: Ctx, id: string, status: string) =>
  c.q("update wa_waitlist set status=$2, updated_at=clock_timestamp() where id=$1", [id, status]);

export async function answerWaitOffer(c: Ctx, w: WaitRow, yes: boolean, at: Date): Promise<Outcome> {
  const start = new Date(w.starts_at), end = new Date(w.ends_at);
  const open = w.status === "offered";
  if (!yes) {
    await setWait(c, w.id, "canceled");
    await say(c, "booking_canceled", { v: "declined" }, { patientId: w.patient_id });
    if (open) await offerWaitlist(c, start, end);
    return { action: tag(c, "waitlist_declined"), review: false };
  }
  const inTime = open && at < new Date(w.offer_expires_at);
  // En modo prueba la cita «cancelada» sigue en la agenda: no se comprueba.
  if (inTime && (c.dry || (await stillFree(c, w.patient_id, start.getTime(), end.getTime())))) {
    const branches = await listActiveBranches(c.q, c.clinicId);
    if (branches.length > 1) {
      // La fila sigue «ofrecida» hasta que elija: si no contesta, vence y pasa al siguiente.
      const sessionId = await newSession(c, "choose_branch", w.patient_id, null);
      await askBranch(c, sessionId, w.patient_id, branches, { slot: { starts_at: iso(start), ends_at: iso(end) }, waitlistId: w.id });
      return { action: tag(c, "booking_data"), review: false };
    }
    await setWait(c, w.id, "booked");
    const appointmentId = await book(c, w.patient_id, iso(start), iso(end));
    return { action: tag(c, "waitlist_booked"), review: false, appointmentId };
  }
  await setWait(c, w.id, "expired");
  // Vencida: primero el turno del siguiente, para que las alternativas no le pisen el horario.
  if (open) await offerWaitlist(c, start, end);
  const sessionId = await newSession(c, "choose_slot", w.patient_id, null);
  await offerSlots(c, sessionId, w.patient_id, null, { kind: "waitlist_taken" });
  return { action: tag(c, "waitlist_taken"), review: false };
}

/** Ciclo del worker: vence ofertas (y pasa al siguiente), sesiones y esperas de días ya pasados. */
export async function sweep(c: Omit<Ctx, "phone" | "dry">): Promise<number> {
  const now = iso(c.now);
  await c.q("update wa_booking_sessions set step='expired', draft_name=null, draft_doc=null, updated_at=clock_timestamp() where clinic_id=$1 and step = any($2) and expires_at <= $3::timestamptz", [c.clinicId, ACTIVE, now]);
  await c.q("update wa_booking_sessions set draft_name=null, draft_doc=null where clinic_id=$1 and draft_doc is not null and step <> all($2) and updated_at < $3::timestamptz", [c.clinicId, ACTIVE, iso(c.now.getTime() - 24 * 3_600_000)]);
  await c.q("update wa_waitlist set status='expired', updated_at=clock_timestamp() where clinic_id=$1 and status='waiting' and desired_date < $2", [c.clinicId, dayKey(c.now)]);
  // Un aviso que aún espera en cola (fuera de la ventana de envío) no gasta sus 45 minutos.
  const due = await c.q<{ id: string; phone: string; simulated: boolean; starts_at: Date; ends_at: Date }>(
    `select w.id, w.phone, w.simulated, w.offered_starts_at as starts_at, w.offered_ends_at as ends_at from wa_waitlist w
     where w.clinic_id=$1 and w.status='offered' and (w.offered_starts_at <= $2::timestamptz or w.offer_expires_at <= $2::timestamptz
       and not exists (select 1 from wa_outbound o where o.clinic_id=w.clinic_id and o.kind='waitlist_offer' and o.payload->>'waitlistId'=w.id and o.status in ('queued','sending')))
     order by w.offered_starts_at for update of w`,
    [c.clinicId, now],
  );
  for (const w of due) {
    const ctx: Ctx = { ...c, phone: w.phone, dry: w.simulated };
    await setWait(ctx, w.id, "expired");
    await c.q("update wa_outbound set status='skipped' where clinic_id=$1 and kind='waitlist_offer' and payload->>'waitlistId'=$2 and status='queued'", [c.clinicId, w.id]);
    await offerWaitlist(ctx, new Date(w.starts_at), new Date(w.ends_at));
  }
  await offerPanelCancellations(c);
  return due.length;
}

/** El panel marcó citas canceladas o reprogramadas: el rato se ofrece a la lista de espera igual que al cancelar por WhatsApp. */
async function offerPanelCancellations(c: Omit<Ctx, "phone" | "dry">): Promise<void> {
  const freed = await c.q<{ status: string; starts_at: Date; ends_at: Date; phone: string }>(
    `update appointments a set waitlist_pending=false from patients p
     where a.clinic_id=$1 and a.waitlist_pending and p.id=a.patient_id and p.clinic_id=a.clinic_id
     returning a.status, a.starts_at, a.ends_at, coalesce(nullif(p.phone,''), p.guardian_phone, '') as phone`,
    [c.clinicId],
  );
  if (!freed.length) return;
  const [w] = await c.q<{ dry_run: boolean; hours: Hours | null }>(
    "select w.dry_run, k.hours from wa_sessions w join clinics k on k.id=w.clinic_id where w.clinic_id=$1", [c.clinicId]);
  if (!w) return;
  for (const a of freed) {
    const start = new Date(a.starts_at), end = new Date(a.ends_at);
    const offered = Math.min(end.getTime(), start.getTime() + MINUTES * 60_000);
    if ((a.status !== "Cancelada" && a.status !== "Reprogramada") || !withinHours(start.getTime(), offered, w.hours?.days?.length ? w.hours : null)) continue;
    // Quien canceló no recibe la oferta de su propio horario.
    const digits = a.phone.replace(/\D/g, "");
    await offerWaitlist({ ...c, phone: digits ? `58${digits.slice(-10)}` : "", dry: w.dry_run !== false }, start, end);
  }
}

/** BAJA o recepción escribiendo: se cierra la conversación de agendamiento. */
export async function closeBooking(q: Q, clinicId: string, phone: string, optOut: boolean) {
  await q("update wa_booking_sessions set step='canceled', draft_name=null, draft_doc=null, updated_at=clock_timestamp() where clinic_id=$1 and phone=$2 and step = any($3)", [clinicId, phone, ACTIVE]);
  if (optOut) {
    await q("update wa_waitlist set status='canceled', updated_at=clock_timestamp() where clinic_id=$1 and phone=$2 and status='waiting'", [clinicId, phone]);
    // Con un horario ofrecido: vence ya, y el siguiente ciclo se lo pasa a quien sigue en la fila.
    await q("update wa_waitlist set offer_expires_at=now(), updated_at=clock_timestamp() where clinic_id=$1 and phone=$2 and status='offered'", [clinicId, phone]);
  }
  await q("update wa_outbound set status='skipped' where clinic_id=$1 and to_phone=$2 and status='queued' and kind = any($3)",
    [clinicId, phone, [...QUESTIONS, "waitlist_offer"]]);
}
