/**
 * Lo que llega por WhatsApp sobre avisos de soporte. Con SUPPORT_WHATSAPP_ENABLED apagada no hace nada.
 * Quien contesta a un aviso no es un paciente: se le responde una vez al día y no entra en «Respuestas por revisar».
 */
import { randomUUID } from "node:crypto";
import { type Query, sql } from "@/lib/db";
import { unaVezAlDia } from "@/lib/email-reset";
import { sendTemplate } from "@/lib/whatsapp/client";
import { patientIdsForPhone } from "@/lib/whatsapp/match";
import type { ParsedEvent } from "@/lib/whatsapp/parse";
import { canReply } from "@/lib/whatsapp/queue";

export const SOLO_AVISOS = "Este número solo envía avisos. Contesta en Citadent, en Soporte 24/7.";

const encendido = () => process.env.SUPPORT_WHATSAPP_ENABLED === "true";

/** Avisos de soporte que se le enviaron por WhatsApp a ese número. */
const AVISADO = "support_avisos a join support_tickets t on t.id = a.ticket_id join users u on u.id = t.user_id where a.canal='WhatsApp' and u.phone = '+' || $1";

/**
 * true = es la contestación a un aviso de soporte y ya quedó atendida. Si el número además es de un paciente, solo se
 * toma como soporte lo que cita el aviso, o lo escrito sin citar cuando en 48 h se le envió un aviso de soporte y
 * ningún recordatorio de cita. Botones, horas elegidas y STOP/ALTA siempre siguen como paciente.
 */
export async function atenderRespuestaSoporte(ev: Extract<ParsedEvent, { type: "message" }>): Promise<boolean> {
  if (!encendido() || !ev.from || ev.buttonPayload || ev.intent === "stop" || ev.intent === "alta") return false;
  const [avisado] = await sql<{ reciente: boolean; citado: boolean }>(
    `select coalesce(bool_or(a.at > now() - interval '48 hours'), false) as reciente, coalesce(bool_or(a.wamid = $2), false) as citado
     from ${AVISADO} having count(*) > 0`,
    [ev.from, ev.contextWamid ?? ""],
  );
  if (!avisado) return false;
  if (!avisado.citado && (await patientIdsForPhone(sql, ev.from)).length) {
    const [cita] = await sql("select 1 from wa_outbound where to_phone=$1 and (sent_at > now() - interval '48 hours' or wamid=$2) limit 1", [ev.from, ev.contextWamid ?? ""]);
    if (ev.contextWamid || cita || !avisado.reciente) return false;
  }
  const [nuevo] = await sql(
    "insert into wa_inbound (id, event_key, from_phone, context_wamid, intent, action, received_at, processed_at) values ($1,$2,$3,$4,$5,'soporte',now(),now()) on conflict (event_key) do nothing returning id",
    [randomUUID(), ev.eventKey, ev.from, ev.contextWamid ?? null, ev.intent],
  );
  if (nuevo && canReply(ev.from) && (await unaVezAlDia("wa_soporte", ev.from))) {
    await sendTemplate({ messaging_product: "whatsapp", to: ev.from, type: "text", text: { body: SOLO_AVISOS } });
  }
  return true;
}

/** Estado de entrega de un aviso: confirma lo que quedó sin respuesta, o lo pasa a correo si falló. */
export async function estadoAvisoSoporte(q: Query, ev: Extract<ParsedEvent, { type: "status" }>) {
  await q(
    `update support_avisos set ok=$3, wamid=$1, pendiente_hasta = case when $3::boolean then null else now() end
     where canal='WhatsApp' and (wamid=$1 or 'soporte-' || message_id || '-' || paso = $2)`,
    [ev.wamid, ev.ref ?? "", ev.status !== "failed"],
  );
}
