// Textos que se abren en WhatsApp. Nunca llevan el motivo de la cita ni nada clínico.
import { fullName } from "./mask";
import { addDays, dateKey, formatDay, formatTime, timeKey } from "./time";

export type ReminderKind = "24h" | "2h" | "reprogramar" | "nueva_fecha";

/** Saludo según la hora de Venezuela, sin género: «Buenos días, *Ana Pérez*.» Con documento: «… (Doc. V-****1234).» */
export function greeting(name: string, now: Date = new Date(), doc = ""): string {
  const hour = Number(timeKey(now).slice(0, 2));
  const hello = hour >= 5 && hour < 12 ? "Buenos días" : hour >= 12 && hour < 19 ? "Buenas tardes" : "Buenas noches";
  const full = fullName(name);
  return `${hello}${full ? `, *${full}*${doc ? ` (Doc. ${doc})` : ""}` : ""}.`;
}

const farewell = (clinic: string) => `Saludos cordiales,\n*${clinic}*`;
const paragraphs = (...parts: string[]) => parts.join("\n\n");

/** Invitación a control: no depende de una cita. */
export function controlText(data: { clinic: string; to: string; about: string }, now: Date = new Date()): string {
  const visit = data.about ? `la última visita de ${fullName(data.about)}` : "su última visita";
  return paragraphs(
    `${greeting(data.to, now)} Esperamos que se encuentre muy bien.`,
    `Le escribimos de ${data.clinic}. Ya ha pasado un tiempo desde ${visit}; si desea un control, responda este mensaje y con gusto le asignamos una cita.`,
    farewell(data.clinic),
    "_Si prefiere no recibir estos avisos, háganoslo saber._",
  );
}

export function callBackText(clinic: string, name: string, now: Date = new Date()): string {
  return paragraphs(
    `${greeting(name, now)} Esperamos que se encuentre muy bien.`,
    `Le escribimos de ${clinic}. Vimos su llamada y no pudimos atenderle. ¿En qué podemos ayudarle?`,
    farewell(clinic),
  );
}

export type MessageData = {
  clinic: string;
  address: string;
  /** A quién se le escribe y, si es el representante, de quién es la cita. */
  to: string;
  about: string;
  /** Documento del paciente, YA enmascarado. */
  doc?: string;
  startsAt: Date;
  confirmed?: boolean;
  slots?: Date[];
  /** Sede de la cita, si tiene una asignada. */
  branch?: { name: string; address: string };
};

function when(date: Date, now: Date): string {
  const day = dateKey(date);
  if (day === dateKey(now)) return "hoy";
  if (day === addDays(dateKey(now), 1)) return `mañana ${formatDay(day)}`;
  return `el ${formatDay(day)}`;
}

/** Primer nombre, respetando el tratamiento: «Dra. Ana Pérez» → «Dra. Ana». */
export function shortName(name: string): string {
  const parts = name.replace(/\(.*?\)/g, "").trim().split(/\s+/);
  return /^(dr|dra|doctor|doctora|od|odont|sr|sra|lic|ing)\.?$/i.test(parts[0]) ? parts.slice(0, 2).join(" ") : (parts[0] ?? "");
}

export function messageText(kind: ReminderKind, data: MessageData, now: Date = new Date()): string {
  // La hora termina en «p. m.», que ya cierra la frase (también tras la negrita).
  return compose(kind, data, now).replace(/([ap]\.\s?m\.\*?)\./g, "$1");
}

function compose(kind: ReminderKind, data: MessageData, now: Date): string {
  // El documento va junto al nombre del paciente: en el saludo, o en la cita si se escribe al representante.
  const hello = `${greeting(data.to, now, data.about ? "" : data.doc)} Esperamos que se encuentre muy bien.`;
  const cita = data.about ? `la cita de ${fullName(data.about)}${data.doc ? ` (Doc. ${data.doc})` : ""}` : "su cita";
  const at = `*${when(data.startsAt, now)}* a las *${formatTime(data.startsAt)}*`;
  const bye = farewell(data.clinic);
  const sede = data.branch?.name.replace(/\*/g, "").trim();
  const place = sede ? `\n📍 *${/^sede\b/i.test(sede) ? sede : `Sede ${sede}`}*` : "";
  // Con sede manda su dirección; sin sede, la del consultorio como siempre.
  const address = (sede && data.branch?.address) || data.address;
  const placed = place + (sede && data.branch?.address ? `\nDirección: ${data.branch.address.replace(/\.+$/, "")}.` : "");
  if (kind === "24h") {
    const ask = data.confirmed ? "" : "¿Nos confirma la asistencia? ";
    return paragraphs(hello, `Le recordamos ${cita} en ${data.clinic}:\n📅 ${at}${placed}`, `${ask}Si no es posible asistir, le agradecemos avisarnos para ofrecer otro horario.`, `¡Le esperamos!\n${bye}`);
  }
  if (kind === "2h") {
    return paragraphs(
      hello,
      `Le recordamos ${cita} en ${data.clinic}:\n📅 ${at}${place}${address ? `\nDirección: ${address.replace(/\.+$/, "")}.` : ""}`,
      "Responda *SÍ* para confirmar, *NO* si no es posible asistir, o *ESTOY EN CAMINO*.",
      `¡Le esperamos!\n${bye}`,
    );
  }
  if (kind === "nueva_fecha") {
    return paragraphs(hello, `Le informamos que ${cita} en ${data.clinic} quedó para:\n📅 ${at}${placed}`, "Si ese horario no le resulta conveniente, por favor avísenos.", bye);
  }
  const options = (data.slots ?? []).map((slot) => `• *${formatDay(dateKey(slot))}, ${formatTime(slot)}*`);
  return paragraphs(
    hello,
    `Le escribimos de ${data.clinic} para reprogramar ${cita}.`,
    options.length ? ["¿Le conviene alguno de estos horarios?", ...options].join("\n") : "¿Qué día le resulta más conveniente?",
    bye,
  );
}

/** Número para wa.me, o null si es un fijo venezolano (02xx), que no tiene WhatsApp. */
export function whatsappNumber(phone: string | null): string | null {
  if (!phone || /^\+582/.test(phone)) return null;
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 10 ? digits : null;
}

export const whatsappLink = (number: string, text: string) => `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
