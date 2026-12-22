import { allowWhatsappAction, markSentAction } from "@/app/reminder-actions";
import ActionForm from "@/components/ActionForm";
import WhatsAppButton from "@/components/WhatsAppButton";
import { MessageData, messageText, ReminderKind, whatsappLink, whatsappNumber } from "@/lib/messages";
import { contactOf, Visit } from "@/lib/reminders";
import { dateKey, formatDate, formatTime } from "@/lib/time";

type Props = { visit: Visit; kind: ReminderKind; data: MessageData; label: string; primary?: boolean };

/** Botón de WhatsApp de una cita, o lo que falta para poder usarlo. */
export default function Reminder({ visit, kind, data, label, primary }: Props) {
  const number = whatsappNumber(contactOf(visit).phone);
  if (!number) return <span className="muted small">{contactOf(visit).phone ? "Teléfono fijo: llame" : "Sin teléfono"}</span>;
  if (visit.whatsapp_opt_in === false) return <span className="muted small">No quiere mensajes: llame</span>;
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
  return (
    <>
      <WhatsAppButton
        href={whatsappLink(number, messageText(kind, data))}
        onSend={markSentAction.bind(null, visit.id, kind)}
        label={sent ? "Volver a enviar" : label}
        primary={primary && !sent}
      />
      {sent && <span className="muted small">Abierto en WhatsApp {sentDay}{formatTime(sent)}</span>}
    </>
  );
}
