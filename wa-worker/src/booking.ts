// Fase 4 (0 % IA): qué dice un mensaje sobre pedir cita. Funciones puras; el texto del paciente no se guarda.
import { findDate, parseDateRequest } from "./choice.js";
import { isCourtesy, normalizeText } from "./parser.js";

export type PatientDoc = { type: "V" | "E" | "P"; number: string };
export type BookingReply = {
  /** Pide una cita («necesito una cita para mañana»). */
  request: boolean;
  /** Abre con un saludo («Hola…»): está iniciando la conversación. */
  salutes: boolean;
  /** AAAA-MM-DD pedido, si lo dijo. */
  date: string | null;
  wait: boolean;
  stop: boolean;
  consent: "yes" | "no" | null;
  name: string | null;
  doc: PatientDoc | null;
  courtesy: boolean;
  /** Un sí corto («sí», «si quiero», «dale»): solo vale como pedido justo después de invitarle a agendar. */
  go: boolean;
  /** Pide cambiar la sede de una cita que ya tiene. */
  branchChange: boolean;
  /** Mensaje normalizado, solo para reconocer el nombre de una sede. No se guarda. */
  said: string;
};
export const NO_BOOKING: BookingReply = { request: false, salutes: false, date: null, wait: false, stop: false, consent: null, name: null, doc: null, courtesy: false, go: false, branchChange: false, said: "" };

const KIND = "(?:cita|consulta|turno)";
const REQUEST = [
  new RegExp(`\\b(?:necesito|quiero|quisiera|deseo|solicito|requiero|me gustaria|podria|puedo|busco) (?:\\w+ ){0,2}?(?:una |otra )?${KIND}\\b`),
  new RegExp(`\\b(?:agendar|agendo|agendame|agendarme|pedir|sacar|apartar|apartame|reservar|programar|solicitar|cuadrar)(?: (?:una|la|mi|otra))? ${KIND}\\b`),
  /\bcita para (?:hoy|manana|pasado manana|el|este|la proxima|lunes|martes|miercoles|jueves|viernes|sabado|\d)/,
  /\bdisponibilidad\b/,
  new RegExp(`\\b(?:tienen|tiene|tendran|tendra|hay|habra) (?:\\w+ )?(?:${KIND}s?|cupos?|espacio)\\b`),
  new RegExp(`^(?:(?:hola|buenas|buen dia|buenos dias|buenas tardes|buenas noches) )*(?:una )?${KIND}(?: por favor)?$`),
  // Frases cortas que son todo el mensaje: «para agendar», «quiero reservar», «agendar para el lunes».
  /^(?:(?:hola|buenas|buen dia|buenos dias|buenas tardes|buenas noches|si|ok) )*(?:(?:es )?para |(?:quiero|necesito|quisiera|deseo|me gustaria) )?(?:agendar|reservar|(?:sacar|pedir) (?:una )?cita)(?: (?:una )?cita)?(?: para .+)?(?: (?:por favor|porfa|gracias))*$/,
];
/** Habla de una cita que ya existe, o niega: no es pedir una nueva. */
const NOT_REQUEST = /\b(no|cancel\w*|anul\w*|reprogram\w*|reagend\w*|cambi\w*|mover|pospon\w*|posterg\w*|confirm\w*|ya tengo|mi cita)\b/;

export function isBookingRequest(text: string): boolean {
  const n = normalizeText(text);
  return !NOT_REQUEST.test(n) && REQUEST.some((re) => re.test(n));
}

const YES = /^(?:si|sip|claro|ok|vale|dale|de acuerdo|por supuesto|autorizo|acepto)(?: (?:si|claro|que|autorizo|acepto|por favor|gracias|esta bien))*$/;
const NO = /^(?:no|nop)(?: (?:autorizo|gracias|deseo|quiero|acepto))*$/;
const GO = /^(?:si|sip|claro|ok|vale|dale|de acuerdo|por supuesto|bueno)(?: (?:si|claro|dale|quiero|deseo|me gustaria|por favor|porfa|gracias))*$|^(?:quiero|me gustaria)(?: por favor)?$/;
const WAIT =/^(?:(?:si|ok) )?(?:(?:quiero|deseo) )?(?:(?:anotarme|anoteme|anotenme) )?(?:(?:en )?(?:la )?(?:lista de )?)?espera(?: por favor)?$|^(?:anotarme|anoteme|anotenme)(?: por favor)?$/;
const STOP = /^(?:0|cancelar|cancela|ninguno|ninguna|no|no gracias|ya no|dejelo asi)(?: (?:por favor|gracias))*$/;

/** «V-12.345.678», «cédula 12345678», «pasaporte AB123456». Cédula: 5 a 9 números; pasaporte: 5 a 15 caracteres. */
export function parseDocument(text: string): PatientDoc | null {
  let s = normalizeText(text).replace(/^(?:(?:mi|es|la|el|numero|nro|de|documento|cedula|identidad|c i|ci) )+/, "");
  const passport = /^(?:pasaporte|passport|p)(?= |\d)/.test(s);
  if (passport) s = s.replace(/^(?:pasaporte|passport|p) ?(?:(?:numero|nro|es) )?/, "");
  const raw = s.replace(/ /g, "").toUpperCase();
  const id = /^([VE])?(\d{5,9})$/.exec(raw);
  if (!passport && id) return { type: (id[1] as "V" | "E") ?? "V", number: id[2] };
  const looksPassport = passport || /^[A-Z]{1,3}\d{5,12}$/.test(raw);
  return looksPassport && /^[A-Z0-9]{5,15}$/.test(raw) && /\d/.test(raw) ? { type: "P", number: raw } : null;
}

const NOT_NAME = new Set(("hola buenas buenos buen dia dias tardes noches si no gracias cita consulta turno quiero necesito quisiera deseo para hoy manana " +
  "por favor ok agendar reservar dale quecomo cuando donde precio cuanto doctor doctora cancelar espera el").split(" "));
export function parseName(text: string): string | null {
  if (/[?¿\d@]/.test(text)) return null;
  const raw = String(text).replace(/\s+/g, " ").trim().replace(/[.,!]+$/g, "")
    .replace(/^(?:(?:hola|buenas|buenos días|buenos dias|buenas tardes|buenas noches)[,.]? )?(?:(?:me llamo|mi nombre es|soy) )?/i, "").trim();
  if (!/^[\p{L}\p{M}'’ .-]{3,80}$/u.test(raw)) return null;
  const words = raw.split(" ").filter(Boolean);
  if (words.length < 2 || words.length > 6 || words.some((w) => NOT_NAME.has(normalizeText(w)))) return null;
  const flat = raw === raw.toLowerCase() || raw === raw.toUpperCase();
  return words.map((w) => (flat ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w)).join(" ");
}

const MOVE_BRANCH = /\b(?:cambi(?:ar|arla|arme|arlo|o|a|e|en|eme|enme)|mover|mueva|muevan|pasar|pasarla|pasarme|pasen)\b(?: \w+){0,5}? sede\b/;
const asksBranchChange = (n: string) => !/\bno (?:(?:quiero|deseo|voy a) )?(?:cambi|mover|pasar)/.test(n)
  && (MOVE_BRANCH.test(n) || (/\b(?:reprogram|reagend)\w*/.test(n) && /\botra sede\b/.test(n)));

export function parseBooking(text: string, now: Date): BookingReply {
  const n = normalizeText(text);
  const request = isBookingRequest(text);
  return {
    request,
    salutes: /^(?:hola|buenas|buen dia|buenos dias|saludos)\b/.test(n),
    date: request ? findDate(text, now) : parseDateRequest(text, now),
    wait: WAIT.test(n),
    stop: STOP.test(n),
    consent: YES.test(n) ? "yes" : NO.test(n) ? "no" : null,
    name: parseName(text),
    doc: parseDocument(text),
    courtesy: isCourtesy(text),
    go: GO.test(n),
    branchChange: !request && asksBranchChange(n),
    said: n,
  };
}
