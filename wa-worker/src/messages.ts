// Textos de salida. Solo datos no clínicos: nombre y apellido, documento enmascarado, consultorio, fecha y hora. Nunca motivo, diagnóstico ni precios.
// Trato de usted, saludo según la hora de Venezuela. Deterministas (0 % IA).
import type { OfferContext } from "./availability.js";
import { veHour } from "./limits.js";
import { fullName } from "./mask.js";

export type ReminderKind = "r24" | "r2" | "cancel" | "ack_confirm" | "ack_cancel" | "ask_cancel" | "ack_thanks" | "ack_reschedule_offer" | "ack_reschedule_done" | "ack_reschedule_keep";
/** `name`: a quién se escribe. `about`: el paciente, si se escribe a su representante. `doc`: ya enmascarado. */
export type MessageVars = { name: string; about?: string; doc?: string; clinic: string; startsAt: Date; now?: Date; offer?: OfferVars };
/** Lista de horarios de la Fase 3. `requestedDate`: AAAA-MM-DD que pidió el paciente. */
export type OfferVars = { context: OfferContext; requestedDate?: string | null; slots: { idx: number; starts_at: string }[] };

const fmtDay = new Intl.DateTimeFormat("es-VE", { timeZone: "America/Caracas", weekday: "long", day: "2-digit", month: "2-digit" });
const fmtTime = new Intl.DateTimeFormat("es-VE", { timeZone: "America/Caracas", hour: "numeric", minute: "2-digit", hour12: true });

type Moment = "día" | "tarde" | "noche";
const moment = (now: Date): Moment => {
  const h = veHour(now);
  return h >= 5 && h < 12 ? "día" : h >= 12 && h < 19 ? "tarde" : "noche";
};
export const greeting = (now: Date) => ({ día: "Buenos días", tarde: "Buenas tardes", noche: "Buenas noches" })[moment(now)];
const WISH: Record<Moment, string> = { día: "un excelente día", tarde: "una excelente tarde", noche: "una excelente noche" };

const time12 = (at: Date) => fmtTime.format(at).replace(/\s+/g, " ");
/** Día con mayúscula inicial, para líneas que empiezan por la fecha. */
const dayTitle = (at: Date) => fmtDay.format(at).replace(/^./, (c) => c.toUpperCase());
/** Ficha de la cita. `doc` (ya enmascarado) solo se pasa en comprobantes; sin él no queda línea vacía. */
export const card = (at: Date, doc?: string) => [`🗓️ *${dayTitle(at)}*`, `🕐 *${time12(at)}*`, doc ? `🪪 Doc. ${doc}` : ""].filter(Boolean).join("\n");
export const slotList = (slots: { idx: number; starts_at: string }[]) =>
  slots.map((s) => `*${s.idx}* ${dayTitle(new Date(s.starts_at))} · ${time12(new Date(s.starts_at))}`).join("\n");

/** «a. m.» y «p. m.» ya cierran la frase: nunca se les suma otro punto (tampoco tras la negrita). */
const oneDot = (text: string) => text.replace(/([ap]\.\s?m\.\*?)\./g, "$1");

export function renderMessage(kind: ReminderKind, v: MessageVars): string {
  return oneDot(compose(kind, v, v.now ?? new Date()));
}

function compose(kind: ReminderKind, v: MessageVars, now: Date): string {
  const name = fullName(v.name);
  const about = fullName(v.about);
  const who = name ? `, *${name}*` : "";
  const salute = `${greeting(now)}${who}.`;
  const warm = `${salute} Esperamos que se encuentre muy bien.`;
  // Al representante se le nombra al paciente dentro de la frase, sin etiquetas.
  const yourAppt = about ? `la cita de *${about}*` : "su cita";
  const YourAppt = about ? `La cita de *${about}*` : "Su cita";
  const day = `*${fmtDay.format(v.startsAt)}*`;
  const time = `*${time12(v.startsAt)}*`;
  const bye = `*${v.clinic}*`;
  const seeYou = `¡Le esperamos!\n${bye}`;
  const baja = "_Si no desea recibir más avisos, responda BAJA._";
  const options = "Por favor, responda con una opción:\n*1* Confirmar\n*2* Reprogramar\n*3* Cancelar";
  const block = (...parts: string[]) => parts.join("\n\n");
  // Comprobante: el único lugar (junto a la reserva nueva) donde va el documento.
  const receipt = (opening: string, state: string) =>
    block(`${opening} ${YourAppt} ha quedado ${state}.`, card(v.startsAt, v.doc), "Será un placer atenderle.", seeYou);

  switch (kind) {
    case "ack_reschedule_offer": {
      const offer = v.offer!;
      const asked = offer.requestedDate ? `*${fmtDay.format(new Date(`${offer.requestedDate}T12:00:00-04:00`))}*` : "";
      const forAbout = about ? ` para la cita de *${about}*` : "";
      const intro = {
        initial: `Con mucho gusto${who}, le ayudamos a reprogramar ${yourAppt} del ${day} a las ${time}.\n\nEstos son los horarios disponibles:`,
        date: `Con mucho gusto${who}. Para el ${asked} tenemos disponibilidad en estos horarios${forAbout}:`,
        date_full: `Lamentamos informarle${who}, que para el ${asked} no tenemos disponibilidad. Le ofrecemos los horarios más próximos${forAbout}:`,
        taken: `Disculpe${who}, ese horario acaba de ocuparse. Estos son los horarios disponibles ahora${forAbout}:`,
      }[offer.context];
      const range = offer.slots.length > 1 ? `*1*–*${offer.slots.length}*` : "*1*";
      return block(intro, slotList(offer.slots), `Responda con el número de la opción (${range}), indíquenos qué otro día le gustaría, o responda *0* para mantener la actual.`, bye);
    }
    case "ack_reschedule_done":
      return receipt(`¡Excelente${who}!`, "reprogramada");
    case "ack_reschedule_keep":
      return block(`Perfecto${who}. ${YourAppt} se mantiene sin cambios.`, card(v.startsAt), seeYou);
    case "ack_thanks":
      return block(`¡Con mucho gusto${name ? `, ${name}` : ""}! Ha sido un placer atenderle. Que tenga ${WISH[moment(now)]}.`, bye);
    case "ack_confirm":
      return receipt(`¡Gracias por confirmar${who}!`, "confirmada");
    case "ack_cancel":
      return block(`Entendido${who}. ${YourAppt} del ${day} a las ${time} quedó *cancelada*, según su solicitud.`, `Que tenga ${WISH[moment(now)]}.\n${bye}`);
    case "ask_cancel":
      return block(`Para evitar errores${who}, ¿nos confirma que desea cancelar ${yourAppt}?`, card(v.startsAt), "*1* Cancelar\n*2* Mantener mi cita\n*3* Reprogramar", bye);
    case "cancel":
      return block(salute, `Le informamos que ${yourAppt} del ${day} a las ${time} quedó *cancelada*.\nSi desea acordar una nueva fecha, con gusto le atendemos por este medio.`, bye, baja);
    case "r2":
      return block(warm, `Le recordamos ${yourAppt} de *hoy*:`, `🕐 ${time}`, options, seeYou, baja);
    case "r24":
      return block(warm, `Le recordamos ${yourAppt}:`, card(v.startsAt), options, seeYou, baja);
  }
}
