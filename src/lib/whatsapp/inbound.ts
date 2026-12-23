import { randomUUID } from "node:crypto";
import { type Query, transaction } from "@/lib/db";
import { matchByPhone, matchOutbound, patientIdsForPhone } from "./match";
import type { ParsedEvent, WaStatus } from "./parse";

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
      await transaction((q) => handleMessage(q, msg));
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

async function handleMessage(q: Query, ev: MessageEvent) {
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

  if (ev.intent === "stop") {
    await q("insert into wa_optout (phone, source) values ($1,'whatsapp') on conflict (phone) do nothing", [ev.from]);
    const ids = await patientIdsForPhone(q, ev.from);
    if (ids.length) await q("update patients set whatsapp_opt_in=false, updated_at=now() where id = any($1)", [ids]);
    action = "stop";
  } else if (ev.intent === "alta") {
    await q("delete from wa_optout where phone=$1", [ev.from]);
    action = "alta";
  } else if (ev.intent === "confirm" || ev.intent === "camino" || ev.intent === "no" || ev.intent === "reprog") {
    const assoc = (await matchOutbound(q, ev.from, ev.buttonPayload, ev.contextWamid)) ?? (await matchByPhone(q, ev.from));
    if (!assoc) {
      action = "unmatched";
      needsReview = true;
    } else {
      outboundId = assoc.outboundId;
      appointmentId = assoc.appointmentId;
      if (ev.intent === "no" || ev.intent === "reprog") {
        // "no" y "reprog" no cambian la cita: quedan para que el consultorio llame.
        action = ev.intent === "no" ? "no_review" : "reprog_review";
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
  return rows.length ? intent : "ignored";
}
