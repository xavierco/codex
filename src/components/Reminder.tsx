import { allowWhatsappAction, markSentAction } from "@/app/reminder-actions";
import ActionForm from "@/components/ActionForm";
import WhatsAppButton from "@/components/WhatsAppButton";
import { MessageData, messageText, ReminderKind, whatsappLink, whatsappNumber } from "@/lib/messages";
import { contactOf, Visit } from "@/lib/reminders";
import { dateKey, formatDate, formatTime } from "@/lib/time";

type Props = { visit: Visit; kind: ReminderKind; data: MessageData; label: string; primary?: boolean };

/** Por qué no se le puede escribir a este paciente (null: sí se puede). */
export function sinRecordatorio(visit: Visit): string | null {
  const { phone } = contactOf(visit);
  if (!whatsappNumber(phone)) return phone ? "Teléfono fijo: llame" : "Sin teléfono";
  if (visit.whatsapp_opt_in === false) return "No quiere mensajes: llame";
  return visit.whatsapp_opt_in ? null : "Falta su permiso de WhatsApp";
}

/** Botón de WhatsApp de una cita, o lo que falta para poder usarlo. */
export default function Reminder({ visit, kind, data, label, primary }: Props) {
  const number = whatsappNumber(contactOf(visit).phone);
  if (!number || visit.whatsapp_opt_in === false) return <span className="muted small">{sinRecordatorio(visit)}</span>;
  if (!visit.whatsapp_opt_in) {
    return (
      <ActionForm
        action={allowWhatsappAction.bind(null, visit.patient_id)}
        submit="Aceptó WhatsApp"
        className="inline"
        buttonClass="button"
        confirm={`¿${visit.patient_name} aceptó recibir mensajes por WhatsApp sobre sus citas?`}
      />
    );
  }
  const sent = visit.sent[kind];
  const sentDay = sent && dateKey(sent) !== dateKey() ? `${formatDate(dateKey(sent))} ` : "";
  const enlace = { href: whatsappLink(number, messageText(kind, data)), onSend: markSentAction.bind(null, visit.id, kind) };
  // «Enviado» quiere decir que se abrió WhatsApp con el mensaje: lo envía la persona allí.
  if (sent && (kind === "24h" || kind === "2h")) {
    return (
      <span className="muted small">
        Recordatorio enviado {sentDay && `el ${sentDay}`}a las {formatTime(sent)} · <WhatsAppButton {...enlace} label="Repetir" className="repetir" />
      </span>
    );
  }
  return (
    <>
      <WhatsAppButton {...enlace} label={sent ? "Volver a enviar" : label} primary={primary && !sent} />
      {sent && <span className="muted small">Abierto en WhatsApp {sentDay}{formatTime(sent)}</span>}
    </>
  );
}
