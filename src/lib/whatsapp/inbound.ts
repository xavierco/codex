import { randomUUID } from "node:crypto";
import { type Query, transaction } from "@/lib/db";
import { atenderRespuestaSoporte, estadoAvisoSoporte } from "@/lib/support/whatsapp";
import { cancelByPatient, lockedTarget, moveByPatient, sendReply, slotOffered, type Reply } from "./actions";
import { matchByPhone, matchOutbound, outboundIdFromPayload, patientIdsForPhone } from "./match";
import { SLOT_RE, type ParsedEvent, type WaStatus } from "./parse";

type MessageEvent = Extract<ParsedEvent, { type: "message" }>;
type StatusEvent = Extract<ParsedEvent, { type: "status" }>;

/** Estados desde los que cada estado de entrega puede avanzar. Nunca retrocede. */
const ADVANCE_FROM: Record<Exclude<WaStatus, "failed">, string[]> = {
  sent: ["queued", "sending"],
  delivered: ["queued", "sending", "sent"],
  read: ["queued", "sending", "sent", "delivered"],
};

/** Procesa eventos del webhook. Cada evento va en su propia transacción; la idempotencia es por event_key. */
export async function processEvents(events: ParsedEvent[]): Promise<void> {
  for (const ev of events) {
    if (ev.type === "message") {
      const msg: MessageEvent = ev;
      if (await atenderRespuestaSoporte(msg)) continue; // contestó a un aviso de soporte: no es un paciente
      // La disponibilidad se consulta antes de abrir la transacción; el choque se vuelve a revisar dentro, con la agenda bloqueada.
      const offered = msg.intent === "slot" && (await slotOffered(msg.from, msg.buttonPayload));
      const reply = await transaction((q) => handleMessage(q, msg, offered));
      if (reply) await sendReply(reply);
    } else {
      const st: StatusEvent = ev;
      await transaction((q) => handleStatus(q, st));
    }
  }
}

async function handleStatus(q: Query, ev: StatusEvent) {
  const [row] = await q<{ id: string }>(
    "insert into wa_inbound (id, event_key, context_wamid, intent, received_at) values ($1,$2,$3,$4,now()) on conflict (event_key) do nothing returning id",
    [randomUUID(), ev.eventKey, ev.wamid, `status:${ev.status}`],
  );
  if (!row) return;
  await estadoAvisoSoporte(q, ev);
  if (ev.status === "failed") {
    await q(
      "update wa_outbound set status='failed', error_code=$2, error_title=$3 where wamid=$1 and status = any($4)",
      [ev.wamid, ev.errorCode ?? null, ev.errorTitle ?? null, ["queued", "sending", "sent", "failed"]],
    );
  } else {
    await q("update wa_outbound set status=$2 where wamid=$1 and status = any($3)", [ev.wamid, ev.status, ADVANCE_FROM[ev.status]]);
  }
  await q("update wa_inbound set action=$2, processed_at=now() where id=$1", [row.id, `status:${ev.status}`]);
}

async function handleMessage(q: Query, ev: MessageEvent, offered: boolean): Promise<Reply | undefined> {
  const [row] = await q<{ id: string }>(
    "insert into wa_inbound (id, event_key, from_phone, context_wamid, intent, received_at) values ($1,$2,$3,$4,$5,now()) on conflict (event_key) do nothing returning id",
    [randomUUID(), ev.eventKey, ev.from || null, ev.contextWamid ?? null, ev.intent],
  );
  if (!row) return; // Duplicado: ya se procesó.

  if (!ev.from) {
    // Sin teléfono (usuario por nombre de usuario): no se asocia ni se actúa; queda para revisión.
    await q("update wa_inbound set action='no_phone', needs_review=true, processed_at=now() where id=$1", [row.id]);
    return;
  }

  let outboundId: string | null = null;
  let appointmentId: string | null = null;
  let action = "ignored";
  let needsReview = false;
  let reply: Reply | undefined;

  // Cancelar, reprogramar y elegir hora: solo con el identificador del propio recordatorio, nunca por texto libre.
  const slot = ev.intent === "slot" ? SLOT_RE.exec(ev.buttonPayload ?? "") : null;
  const ownId = slot ? slot[1] : ev.intent === "cancel" || ev.intent === "reprog" ? outboundIdFromPayload(ev.buttonPayload) : null;
  const target = ownId ? await lockedTarget(q, ev.from, ownId) : null;

  if (target) {
    outboundId = target.outboundId;
    appointmentId = target.appointmentId;
    action = "ignored"; // Cita pasada, cancelada o ya movida: no cambia.
    if (ev.intent === "cancel") {
      if (await cancelByPatient(q, target)) {
        action = "cancelled_wa";
        needsReview = true; // Para que el consultorio sepa que se liberó la hora.
        reply = { kind: "options", to: ev.from, outboundId: target.outboundId, taken: false };
      }
    } else if (ev.intent === "reprog") {
      if (target.movable) {
        action = "reprog_review"; // Queda visible hasta que el paciente elija hora.
        needsReview = true;
        reply = { kind: "options", to: ev.from, outboundId: target.outboundId, taken: false };
      }
    } else if (slot && target.movable) {
      const start = new Date(Number(slot[2]) * 1000);
      const moved = offered ? await moveByPatient(q, target, start) : null;
      if (moved) {
        appointmentId = moved;
        action = "moved_wa";
        needsReview = true;
        reply = { kind: "moved", to: ev.from, start, clinicId: target.clinicId, appointmentId: moved };
      } else {
        action = "slot_taken";
        reply = { kind: "options", to: ev.from, outboundId: target.outboundId, taken: true };
      }
    }
  } else if (ev.intent === "stop") {
    await q("insert into wa_optout (phone, source) values ($1,'whatsapp') on conflict (phone) do nothing", [ev.from]);
    const ids = await patientIdsForPhone(q, ev.from);
    if (ids.length) await q("update patients set whatsapp_opt_in=false, updated_at=now() where id = any($1)", [ids]);
    action = "stop";
  } else if (ev.intent === "alta") {
    await q("delete from wa_optout where phone=$1", [ev.from]);
    action = "alta";
  } else if (ev.intent === "confirm" || ev.intent === "camino" || ev.intent === "no" || ev.intent === "reprog" || ev.intent === "cancel") {
    const assoc = (await matchOutbound(q, ev.from, ev.buttonPayload, ev.contextWamid)) ?? (await matchByPhone(q, ev.from));
    if (!assoc) {
      action = "unmatched";
      needsReview = true;
    } else {
      outboundId = assoc.outboundId;
      appointmentId = assoc.appointmentId;
      if (ev.intent === "no" || ev.intent === "reprog" || ev.intent === "cancel") {
        // Sin verificación del botón no se cambia la cita: queda para que el consultorio llame.
        action = ev.intent === "reprog" ? "reprog_review" : "no_review";
        needsReview = true;
      } else {
        action = await applyAppointment(q, ev.intent, assoc.appointmentId);
      }
    }
  }

  // clinic_id toma la clínica de la cita. Sin cita asociada queda null: esa fila no sale en ninguna lista de revisión.
  await q(
    "update wa_inbound set outbound_id=$2, appointment_id=$3, clinic_id=(select clinic_id from appointments where id=$3), action=$4, needs_review=$5, processed_at=now() where id=$1",
    [row.id, outboundId, appointmentId, action, needsReview],
  );
  return reply;
}

/** UPDATE condicional atómico: solo cambia si el estado y el horario lo permiten. */
async function applyAppointment(q: Query, intent: "confirm" | "camino", id: string): Promise<string> {
  const rows =
    intent === "confirm"
      ? await q("update appointments set status='Confirmada', updated_at=now() where id=$1 and status='Pendiente' and starts_at > now() returning id", [id])
      : await q(
          `update appointments set status='En camino', updated_at=now()
           where id=$1 and status in ('Pendiente','Confirmada')
             and to_char(starts_at at time zone 'America/Caracas', 'YYYY-MM-DD') = to_char(now() at time zone 'America/Caracas', 'YYYY-MM-DD')
             and starts_at - interval '3 hours' <= now()
           returning id`,
          [id],
        );
  if (!rows.length) return "ignored";
  await q(
    `insert into audit_log (clinic_id, user_id, action, entity, entity_id, detail)
     select clinic_id, created_by, 'cita_estado', 'appointment', id, $2 from appointments where id=$1`,
    [id, `${intent === "confirm" ? "Confirmada" : "En camino"} por el paciente (WhatsApp)`],
  );
  return intent;
}
