// Fase 3: reprogramación por WhatsApp (0 % IA). Todo corre dentro de la transacción y el candado de agenda de applyReply.
import { randomUUID } from "node:crypto";
import { addDays, dayKey, isFree, proposeSlots, SEARCH_DAYS, instant, type Agenda, type Hours, type OfferContext, type Slot } from "./availability.js";
import { offerWaitlist } from "./booking-flow.js";
import type { Choice } from "./choice.js";
import type { GestionPayload, ReminderKind } from "./messages.js";

export type Q = <R>(text: string, params?: unknown[]) => Promise<R[]>;
export const OFFER_TTL_MS = 2 * 3_600_000;
/** Estados en los que la cita todavía está en pie. */
const OPEN = ["Pendiente", "Confirmada", "En camino"];
/** Estados que ocupan el horario: los mismos que la agenda del panel. */
const BUSY = ["Pendiente", "Confirmada", "En camino", "En sala", "Atendida"];
const BY_PATIENT = "por el paciente (WhatsApp Web)";

export type OfferRow = {
  id: string; appointment_id: string; appt_starts_at: Date; slots: Slot[];
  created_at: Date; updated_at: Date; expires_at: Date;
};
export type Appt = { id: string; patient_id: string; status: string; starts_at: Date; ends_at: Date; doctor_id: string | null };
export type Ctx = { q: Q; clinicId: string; phone: string; dry: boolean; now: Date };

/** La cola admite una fila por (cita, tipo, hora): un aviso repetido vuelve a la cola con los datos nuevos. */
export async function requeue(c: Ctx, kind: ReminderKind, appointmentId: string, patientId: string, payload?: GestionPayload): Promise<boolean> {
  const rows = await c.q(
    `insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, transport, payload)
     select $1, a.clinic_id, a.id, a.patient_id, $5, $6, a.starts_at, $7, 'baileys', $8::jsonb
     from appointments a join patients p on p.id=a.patient_id and p.clinic_id=a.clinic_id
     where a.id=$2 and a.clinic_id=$3 and a.patient_id=$4 and p.whatsapp_opt_in = true
       and not exists (select 1 from wa_optout x where x.phone=$6)
     on conflict (appointment_id, kind, appt_starts_at) do update set status='queued', to_phone=excluded.to_phone, attempts=0,
       next_attempt_at=excluded.next_attempt_at, created_at=excluded.created_at, sent_at=null, wamid=null, error_code=null, error_title=null, payload=excluded.payload
     returning id`,
    [randomUUID(), appointmentId, c.clinicId, patientId, kind, c.phone, `wa_web_${kind}`, payload ? JSON.stringify(payload) : null],
  );
  return rows.length > 0;
}

export async function loadAppt(c: Ctx, id: string): Promise<Appt | null> {
  const [a] = await c.q<Appt>(
    "select id, patient_id, status, starts_at, ends_at, doctor_id from appointments where id=$1 and clinic_id=$2 for update",
    [id, c.clinicId],
  );
  return a ? { ...a, starts_at: new Date(a.starts_at), ends_at: new Date(a.ends_at) } : null;
}

/** Horario del consultorio y ratos ocupados del mismo médico (o todos si no hay médicos activos) y del mismo paciente. */
export async function agenda(c: Ctx, a: Appt, until: string): Promise<Agenda> {
  const [clinic] = await c.q<{ hours: Hours | null }>("select hours from clinics where id=$1", [c.clinicId]);
  const busy = await c.q<{ starts_at: Date; ends_at: Date }>(
    `select o.starts_at, o.ends_at from appointments o
     where o.clinic_id=$1 and o.id<>$2 and o.status = any($3) and o.ends_at > $4::timestamptz and o.starts_at < $5::timestamptz
       and (o.patient_id=$6 or o.doctor_id is not distinct from $7::text or not exists (select 1 from doctors d where d.clinic_id=$1 and d.active))`,
    [c.clinicId, a.id, BUSY, c.now.toISOString(), new Date(instant(until, "00:00")).toISOString(), a.patient_id, a.doctor_id],
  );
  const minutes = Math.round((a.ends_at.getTime() - a.starts_at.getTime()) / 60_000);
  return {
    hours: clinic?.hours?.days?.length ? clinic.hours : null,
    busy: busy.map((r) => ({ start: new Date(r.starts_at).getTime(), end: new Date(r.ends_at).getTime() })),
    minutes: minutes > 0 ? minutes : 30, now: c.now, currentStart: a.starts_at,
  };
}
export const horizon = (c: Ctx, from: string | null) => {
  const today = dayKey(c.now);
  return addDays(from && from > today ? from : today, SEARCH_DAYS + 2);
};

/** Un teléfono con citas en pie de dos pacientes: no se adivina cuál. */
export async function sharedPhone(c: Ctx): Promise<boolean> {
  const rows = await c.q<{ patient_id: string }>(
    `select distinct p.id as patient_id from patients p join appointments a on a.patient_id=p.id and a.clinic_id=p.clinic_id
     where p.clinic_id=$1 and right(regexp_replace(coalesce(nullif(p.phone,''), p.guardian_phone, ''),'\\D','','g'),10)=right($2,10)
       and a.status = any($3) and a.starts_at > $4::timestamptz`,
    [c.clinicId, c.phone, OPEN, c.now.toISOString()],
  );
  return rows.length > 1;
}

export async function closeOffers(q: Q, clinicId: string, phone: string) {
  await q("update wa_reschedule_offers set status='superseded', updated_at=clock_timestamp() where clinic_id=$1 and phone=$2 and status='open'", [clinicId, phone]);
  await q("update wa_outbound set status='skipped' where clinic_id=$1 and to_phone=$2 and kind='ack_reschedule_offer' and status='queued'", [clinicId, phone]);
}

/** El pedido de reprogramar quedó resuelto: sale de «por revisar». */
const resolveReviews = (c: Ctx, appointmentId: string) => c.q(
  "update wa_inbound set needs_review=false where clinic_id=$1 and appointment_id=$2 and action in ('reschedule_offered','sim_reschedule_offered','reprog_review')",
  [c.clinicId, appointmentId],
);

/** Paso A: calcula horarios, reemplaza cualquier oferta anterior y encola el mensaje. False = que lo vea una persona. */
export async function startOffer(c: Ctx, appointmentId: string, requested: string | null, payload?: GestionPayload, max?: number): Promise<boolean> {
  const a = await loadAppt(c, appointmentId);
  if (!a) return false;
  const { context, slots } = proposeSlots(await agenda(c, a, horizon(c, requested)), requested, max);
  if (!slots.length || !(await requeue(c, "ack_reschedule_offer", a.id, a.patient_id, payload))) return false;
  // La fila recién encolada no se descarta al cerrar lo anterior.
  await c.q("update wa_reschedule_offers set status='superseded', updated_at=clock_timestamp() where clinic_id=$1 and phone=$2 and status='open'", [c.clinicId, c.phone]);
  await c.q(
    `insert into wa_reschedule_offers (id, clinic_id, phone, appointment_id, appt_starts_at, slots, context, requested_date, simulated, expires_at, created_at, updated_at)
     values ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,clock_timestamp(),clock_timestamp())`,
    [randomUUID(), c.clinicId, c.phone, a.id, a.starts_at.toISOString(), JSON.stringify(slots), context, requested, c.dry,
      new Date(c.now.getTime() + OFFER_TTL_MS).toISOString()],
  );
  return true;
}

async function refresh(c: Ctx, offer: OfferRow, a: Appt, slots: Slot[], context: OfferContext, requested: string | null): Promise<boolean> {
  if (!slots.length || !(await requeue(c, "ack_reschedule_offer", a.id, a.patient_id))) return false;
  await c.q(
    "update wa_reschedule_offers set slots=$2::jsonb, context=$3, requested_date=$4, expires_at=$5, updated_at=clock_timestamp() where id=$1",
    [offer.id, JSON.stringify(slots), context, requested, new Date(c.now.getTime() + OFFER_TTL_MS).toISOString()],
  );
  return true;
}

export type Outcome = { action: string; review: boolean };

/** Mueve la cita (horario ya verificado libre), deja auditoría y descarta lo que seguía en cola para la hora anterior. */
export async function moveAppointment(c: Ctx, a: Appt, startsAt: string, endsAt: string) {
  await c.q(
    "update appointments set starts_at=$3, ends_at=$4, status='Confirmada', updated_at=now() where id=$1 and clinic_id=$2",
    [a.id, c.clinicId, startsAt, endsAt],
  );
  await c.q(
    `insert into audit_log (clinic_id, user_id, action, entity, entity_id, detail)
     select clinic_id, created_by, 'cita_estado', 'appointment', id, $3 from appointments where id=$1 and clinic_id=$2`,
    [a.id, c.clinicId, `Reprogramada ${BY_PATIENT}: ${a.starts_at.toISOString()} → ${startsAt}`],
  );
  // Si desactivaron la sede de la cita, pasa a la principal activa (o queda sin sede).
  await c.q(
    `update appointments a set branch_id = (select id from clinic_branches where clinic_id=$2 and is_active
       order by is_default desc, sort_order, name, id limit 1)
     where a.id=$1 and a.clinic_id=$2 and exists (select 1 from clinic_branches b where b.id=a.branch_id and b.clinic_id=$2 and not b.is_active)`,
    [a.id, c.clinicId],
  );
  // Nada de lo que seguía en cola para la hora anterior debe salir.
  await c.q("update wa_outbound set status='skipped' where clinic_id=$1 and appointment_id=$2 and status='queued'", [c.clinicId, a.id]);
  await c.q("update wa_inbound set needs_review=false where clinic_id=$1 and appointment_id=$2 and action='ask_cancel'", [c.clinicId, a.id]);
}

/** Paso B: respuesta a una oferta abierta. Solo mueve la cita si sigue en pie y el horario sigue libre. */
export async function answerOffer(c: Ctx, offer: OfferRow, choice: Choice): Promise<Outcome> {
  const tag = (action: string) => (c.dry ? `sim_${action}` : action);
  const a = await loadAppt(c, offer.appointment_id);
  if (!a || !OPEN.includes(a.status) || a.starts_at.getTime() !== new Date(offer.appt_starts_at).getTime() || a.starts_at <= c.now) {
    await closeOffers(c.q, c.clinicId, c.phone); // cancelada, movida o ya pasó: no se resucita
    return { action: "offer_stale", review: true };
  }
  if (await sharedPhone(c)) return { action: "reprog_review", review: true };

  if (choice.type !== "date") {
    // Un número solo vale si la lista llegó a salir: con la oferta aún en cola no se sabe qué contesta.
    const seen = await c.q(
      `select 1 from wa_outbound where clinic_id=$1 and appointment_id=$2 and to_phone=$3 and kind='ack_reschedule_offer'
         and (status in ('sending','sent','delivered','read') or ($4::boolean and status='skipped' and error_code='dry_run'))`,
      [c.clinicId, a.id, c.phone, c.dry],
    );
    if (!seen.length) return { action: "offer_unseen", review: true };
  }

  if (choice.type === "keep") {
    await c.q("update wa_reschedule_offers set status='kept', updated_at=clock_timestamp() where id=$1", [offer.id]);
    await c.q("update wa_outbound set status='skipped' where clinic_id=$1 and appointment_id=$2 and kind='ack_reschedule_offer' and status='queued'", [c.clinicId, a.id]);
    await resolveReviews(c, a.id);
    await requeue(c, "ack_reschedule_keep", a.id, a.patient_id);
    return { action: tag("kept_schedule"), review: false };
  }

  if (choice.type === "date") {
    const { context, slots } = proposeSlots(await agenda(c, a, horizon(c, choice.date)), choice.date);
    const ok = await refresh(c, offer, a, slots, context, choice.date);
    return { action: ok ? tag("reschedule_date_offered") : "reprog_review", review: !ok };
  }

  const slot = offer.slots.find((s) => s.idx === choice.n);
  if (!slot) return { action: "offer_unrecognized", review: true };
  const start = Date.parse(slot.starts_at);
  const current = await agenda(c, a, horizon(c, dayKey(start)));
  if (!isFree(start, current)) {
    const { slots } = proposeSlots(current);
    const ok = await refresh(c, offer, a, slots, "taken", null);
    return { action: ok ? tag("reschedule_taken") : "reprog_review", review: !ok };
  }
  const end = new Date(start + current.minutes * 60_000).toISOString();
  if (!c.dry) await moveAppointment(c, a, slot.starts_at, end);
  // El horario que deja libre va a la lista de espera, igual que al cancelar.
  await offerWaitlist(c, a.starts_at, a.ends_at);
  await c.q("update wa_reschedule_offers set status='completed', chosen=$2::jsonb, updated_at=clock_timestamp() where id=$1", [offer.id, JSON.stringify(slot)]);
  await resolveReviews(c, a.id);
  await requeue(c, "ack_reschedule_done", a.id, a.patient_id);
  return { action: tag("moved_wa"), review: false };
}
