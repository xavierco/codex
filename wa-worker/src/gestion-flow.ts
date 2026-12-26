// Fase 5.1 (0 % IA): atiende un pedido espontáneo. Corre dentro de la transacción con el candado de agenda de applyReply
// y reutiliza la reprogramación (Fase 3), la pregunta de cancelar (Fase 2) y la conversación de la Fase 4.
import { randomUUID } from "node:crypto";
import { closeBooking, findSession, newSession, say } from "./booking-flow.js";
import type { BookingPayload } from "./booking-messages.js";
import type { Gestion } from "./gestion.js";
import { MANUAL_MS } from "./limits.js";
import type { GestionPayload } from "./messages.js";
import { closeOffers, requeue, startOffer, type Ctx } from "./reschedule.js";

const OPEN = ["Pendiente", "Confirmada", "En camino"];
/** El mismo aviso informativo no se repite en este lapso (anti-bucle). */
const REPEAT_MS = 2 * 3_600_000;

type Patient = { id: string; whatsapp_opt_in: boolean | null };
type Appt = { id: string; patient_id: string; status: string; starts_at: Date };
type Info = "no_appt" | "not_found" | "reception";

const PHONE_MATCH = "right(regexp_replace(coalesce(nullif(p.phone,''), p.guardian_phone, ''),'\\D','','g'),10)=right($2,10)";

async function inform(c: Ctx, v: Info, payload: BookingPayload = {}, patientId: string | null = null) {
  const told = await c.q(
    `select 1 from wa_outbound where clinic_id=$1 and to_phone=$2 and kind='gestion_info' and payload->>'v'=$3 and created_at > $4::timestamptz`,
    [c.clinicId, c.phone, v, new Date(c.now.getTime() - REPEAT_MS).toISOString()],
  );
  if (!told.length) await say(c, "gestion_info", { ...payload, v, greet: true }, { patientId });
}

/**
 * Null = no es asunto de esta gestión (hay una conversación de agendamiento abierta y ninguna cita que gestionar).
 * `confirmed` deja la auditoría y el acuse de una confirmación, como en la respuesta a un recordatorio.
 */
export async function handleGestion(
  c: Ctx, g: Gestion, eventKey: string, confirmed: (appointmentId: string, patientId: string) => Promise<void>,
): Promise<"handled" | "duplicate" | null> {
  const tag = (action: string) => (c.dry ? `sim_${action}` : action);
  const patients = await c.q<Patient>(`select p.id, p.whatsapp_opt_in from patients p where p.clinic_id=$1 and ${PHONE_MATCH}`, [c.clinicId, c.phone]);
  const appts = await c.q<Appt>(
    `select a.id, a.patient_id, a.status, a.starts_at from appointments a join patients p on p.id=a.patient_id and p.clinic_id=a.clinic_id
     where a.clinic_id=$1 and ${PHONE_MATCH} and a.status = any($3) and a.starts_at > $4::timestamptz
     order by a.starts_at, a.id`,
    [c.clinicId, c.phone, OPEN, c.now.toISOString()],
  );
  const session = await findSession(c);
  // Sin cita que gestionar, lo que diga pertenece a la conversación abierta (salvo que pregunte por su cita).
  if (!appts.length && session && !(g.kind === "query" && patients.length)) return null;

  const [inbound] = await c.q<{ id: string }>(
    `insert into wa_inbound (id, event_key, from_phone, intent, clinic_id, received_at)
     values ($1,$2,$3,$4,$5,clock_timestamp()) on conflict (event_key) do nothing returning id`,
    [randomUUID(), `baileys:${c.clinicId}:${eventKey}`, c.phone, `gestion_${g.kind}`, c.clinicId],
  );
  if (!inbound) return "duplicate";
  const done = async (action: string, review: boolean, appointmentId: string | null = null) => {
    await c.q("update wa_inbound set action=$2, needs_review=$3, appointment_id=$4, processed_at=now() where id=$1",
      [inbound.id, action, review, appointmentId]);
    return "handled" as const;
  };

  const manual = await c.q(
    "select 1 from wa_inbound where clinic_id=$1 and from_phone=$2 and action='manual_chat' and received_at > $3::timestamptz limit 1",
    [c.clinicId, c.phone, new Date(c.now.getTime() - MANUAL_MS).toISOString()],
  );
  if (manual.length) return done("manual_hold", true, appts[0]?.id);
  if ((await c.q("select 1 from wa_optout where phone=$1", [c.phone])).length) return done("gestion_optout", true, appts[0]?.id);

  // Un cambio sobre una cita que no aparece con este número debe verlo recepción.
  if (!patients.length) {
    await inform(c, "not_found");
    return done("gestion_not_found", g.kind === "cancel" || g.kind === "reschedule");
  }
  if (!appts.length) {
    await closeOffers(c.q, c.clinicId, c.phone);
    const only = patients.length === 1 ? patients[0].id : null;
    // Queda la conversación abierta: si responde un día, la Fase 4 le ofrece horarios.
    const sessionId = only ? (session?.id ?? (await newSession(c, "choose_slot", only, null))) : undefined;
    await inform(c, "no_appt", { sessionId }, only);
    return done("gestion_no_appt", false);
  }
  if (new Set(appts.map((a) => a.patient_id)).size > 1) {
    await inform(c, "reception");
    return done("gestion_shared", true);
  }

  const target = appts[0];
  const patient = patients.find((p) => p.id === target.patient_id)!;
  if (patient.whatsapp_opt_in !== true) {
    await inform(c, "reception", {}, patient.id);
    return done("gestion_no_consent", true, target.id);
  }
  // Es una solicitud nueva y clara: lo que estaba a medias queda atrás.
  await closeBooking(c.q, c.clinicId, c.phone, false);
  await closeOffers(c.q, c.clinicId, c.phone);
  await c.q("update wa_outbound set status='skipped' where clinic_id=$1 and to_phone=$2 and kind in ('ask_cancel','ack_query') and status='queued'", [c.clinicId, c.phone]);
  await c.q("update wa_inbound set needs_review=false where clinic_id=$1 and from_phone=$2 and action='ask_cancel'", [c.clinicId, c.phone]);

  const payload: GestionPayload = {
    gestion: true, greet: true, shared: patients.length > 1,
    later: appts[1] ? new Date(appts[1].starts_at).toISOString() : undefined,
  };

  if (g.kind === "reschedule") {
    if (await startOffer(c, target.id, g.date, payload, 3)) return done(tag("reschedule_offered"), true, target.id);
    await inform(c, "reception", {}, patient.id);
    return done("reprog_review", true, target.id);
  }
  if (g.kind === "cancel") {
    // Nunca de golpe: se pregunta (1 cancelar, 2 mantener, 3 reprogramar).
    await requeue(c, "ask_cancel", target.id, patient.id, payload);
    return done(tag("ask_cancel"), true, target.id);
  }
  if (g.kind === "confirm" && target.status === "Pendiente") {
    if (!c.dry) {
      await c.q("update appointments set status='Confirmada', updated_at=now() where id=$1 and clinic_id=$2 and status='Pendiente'", [target.id, c.clinicId]);
      await confirmed(target.id, patient.id);
      await requeue(c, "ack_confirm", target.id, patient.id, { ...payload, greet: false });
    }
    return done(tag("confirm"), c.dry, target.id);
  }
  await requeue(c, "ack_query", target.id, patient.id, { ...payload, already: g.kind === "confirm" });
  return done(tag(g.kind === "confirm" ? "confirm_repeat" : "query_sent"), false, target.id);
}
