// Fase 5.1 (0 % IA): pedidos espontáneos sobre una cita que ya existe. Función pura; el texto no se guarda.
import { isBookingRequest } from "./booking.js";
import { findDate, refusesReschedule } from "./choice.js";
import { normalizeText } from "./parser.js";

export type GestionKind = "reschedule" | "cancel" | "query" | "confirm";
/** `date`: AAAA-MM-DD al que quiere mover la cita, si lo dijo. */
export type Gestion = { kind: GestionKind; date: string | null };

const APPT = "(?:cita|consulta|turno)";
const HI = "(?:(?:hola|buenas|buen dia|buenos dias|buenas tardes|buenas noches|saludos|disculpe|disculpa|doctor|doctora|dr|dra|si|por favor|porfa) )*";
const TAIL = "(?: (?:por favor|porfa|porfavor|gracias|doctor|doctora|hoy|manana|programada|pendiente|agendada|registrada))*";
const WHEN = "(?:cuando|que dia|que fecha|a que hora|que hora)";

const CANCEL = [
  new RegExp(`\\b(?:cancel|anul)(?:ar|a|e|en|o|eme|enme|ame)? (?:por favor )?(?:la|mi|esta) ${APPT}\\b`),
  new RegExp(`^${HI}(?:necesito|quiero|quisiera|deseo) (?:cancelar|anular)${TAIL}$`),
];
/** En Venezuela «cancelar» también es pagar; y negarse no es pedirlo. */
const NOT_CANCEL = /\b(cuanto|pago|pagar|precio|costo|deuda|saldo|abono|factura|voy a cancelar)\b|\bya (?:\w+ )?cancel|\bno (?:(?:quiero|deseo|vayan a|me) )?(?:cancel|anul)/;
const RESCHEDULE = [
  /\b(?:reprogram(?:ar|arla|o|a|e|en|ame|eme|enme)?|reagend(?:ar|arla|o|a|e|en|ame|eme)?|pospon(?:er|erla|ga|gan)|posterg(?:ar|arla|o|a|ue|uen))\b/,
  new RegExp(`\\b(?:cambi(?:ar|arla|arme|o|a|e|en|eme|enme)|mover|muevo|mueva|muevan|correr|pasar) (?:(?:la |el )?(?:hora|fecha|dia) (?:de )?|de (?:hora|fecha|dia) )?(?:(?:la|mi|esta|de) )?${APPT}\\b`),
];
const CONFIRM = [
  new RegExp(`^${HI}(?:(?:quiero|deseo|quisiera) )?confirm(?:o|ar) (?:mi|la) (?:${APPT}|asistencia)${TAIL}$`),
  new RegExp(`^${HI}(?:voy a ir|voy a asistir|voy|asistire|ire) a (?:mi|la) ${APPT}${TAIL}$`),
];
const QUERY = [
  new RegExp(`\\b${WHEN}(?: \\w+){0,4}? (?:mi|la) ${APPT}\\b`),
  new RegExp(`\\b${WHEN} (?:es que )?(?:tengo|me toca|quedo) (?:\\w+ )?${APPT}\\b`),
  new RegExp(`\\b(?:mi|la) ${APPT} (?:es )?(?:para )?${WHEN}\\b`),
  new RegExp(`^${HI}(?:yo )?tengo (?:(?:alguna|una) )?${APPT}${TAIL}$`),
  new RegExp(`\\b(?:recordar|recordarme|recuerdeme|recuerdame|recuerdenme) (?:\\w+ ){0,3}?(?:mi|la) ${APPT}\\b`),
];
const NOT_QUERY = /\b(disponib\w*|cupos?|otra cita|sacar|agendar|pedir|apartar|reservar|puedo ir|puedo pasar)\b/;

/** «para el martes», «para el 30/12»: solo lo que va después de «para» o «al» (lo anterior suele ser la cita actual). */
function targetDate(text: string, now: Date): string | null {
  const s = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const after = /\b(?:para|al)\b(.*)$/s.exec(s)?.[1];
  return after ? findDate(after, now) : null;
}

export function parseGestion(text: string, now: Date): Gestion | null {
  const n = normalizeText(text);
  if (!n || n.split(" ").length > 30 || isBookingRequest(text)) return null;
  const has = (rules: RegExp[]) => rules.some((re) => re.test(n));
  const of = (kind: GestionKind, date: string | null = null) => ({ kind, date });
  if (has(CANCEL) && !NOT_CANCEL.test(n)) return of("cancel");
  if (has(RESCHEDULE) && !refusesReschedule(text)) return of("reschedule", targetDate(text, now));
  if (has(CONFIRM) && !/[?¿]/.test(text)) return of("confirm");
  return has(QUERY) && !NOT_QUERY.test(n) ? of("query") : null;
}
