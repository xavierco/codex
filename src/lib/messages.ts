// Textos que se abren en WhatsApp. Nunca llevan el motivo de la cita ni nada clínico.
import { addDays, dateKey, formatDay, formatTime } from "./time";

export type ReminderKind = "24h" | "2h" | "reprogramar" | "nueva_fecha";

/** Invitación a control: no depende de una cita. */
export function controlText(data: { clinic: string; to: string; about: string }): string {
  const hello = data.to ? `Hola ${shortName(data.to)}, ` : "Hola, ";
  const visit = data.about ? `la última visita de ${shortName(data.about)}` : "su última visita";
  return `${hello}le escribimos de ${data.clinic}. Ya pasó un tiempo desde ${visit}; si desea un control, responda este mensaje y le damos una cita. Si prefiere no recibir estos avisos, díganoslo.`;
}

export function callBackText(clinic: string, name: string): string {
  const hello = name ? `Hola ${shortName(name)}, ` : "Hola, ";
  return `${hello}le escribimos de ${clinic}. Vimos su llamada y no pudimos atender. ¿En qué le podemos ayudar?`;
}

export type MessageData = {
  clinic: string;
  address: string;
  /** A quién se le escribe y, si es el representante, de quién es la cita. */
  to: string;
  about: string;
  startsAt: Date;
  confirmed?: boolean;
  slots?: Date[];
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
  // La hora termina en «p. m.», que ya cierra la frase.
  return compose(kind, data, now).replace(/([ap]\.\s?m\.)\./g, "$1");
}

function compose(kind: ReminderKind, data: MessageData, now: Date): string {
  const hello = data.to ? `Hola ${shortName(data.to)}, ` : "Hola, ";
  const cita = data.about ? `la cita de ${shortName(data.about)}` : "su cita";
  const at = `${when(data.startsAt, now)} a las ${formatTime(data.startsAt)}`;
  if (kind === "24h") {
    const ask = data.confirmed ? "" : " ¿Nos confirma la asistencia?";
    return `${hello}le recordamos ${cita} en ${data.clinic} ${at}.${ask} Si no es posible venir, avísenos para dar otro horario.`;
  }
  if (kind === "2h") {
    return `${hello}${cita} en ${data.clinic} es ${at}.${data.address ? ` Dirección: ${data.address}.` : ""} ¡Le esperamos! Responda SÍ para confirmar, NO si no puede venir, o ESTOY EN CAMINO.`;
  }
  if (kind === "nueva_fecha") {
    return `${hello}${cita} en ${data.clinic} quedó para ${at}. Si no le sirve, avísenos.`;
  }
  const options = (data.slots ?? []).map((slot) => `• ${formatDay(dateKey(slot))}, ${formatTime(slot)}`);
  return [
    `${hello}le escribimos de ${data.clinic} para reprogramar ${cita}.`,
    ...(options.length ? ["¿Le sirve alguno de estos horarios?", ...options] : ["¿Qué día le queda bien?"]),
  ].join("\n");
}

/** Número para wa.me, o null si es un fijo venezolano (02xx), que no tiene WhatsApp. */
export function whatsappNumber(phone: string | null): string | null {
  if (!phone || /^\+582/.test(phone)) return null;
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 10 ? digits : null;
}

export const whatsappLink = (number: string, text: string) => `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
