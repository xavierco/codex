// Textos de la Fase 4 (agendamiento y lista de espera). Trato de usted; el saludo va solo en el primer mensaje.
import { dayKey, instant } from "./availability.js";
import { branchTitle, card, courtesyTitle, greeting, slotList, type BranchLine } from "./messages.js";
import { fullName } from "./mask.js";

export const BOOKING_KINDS = ["booking_slots", "booking_ask_name", "booking_ask_doc", "booking_ask_consent", "booking_ask_branch", "booking_confirmed", "booking_canceled",
  "waitlist_joined", "waitlist_offer", "waitlist_taken", "gestion_info", "ai_reply"] as const;
export type BookingKind = (typeof BOOKING_KINDS)[number];
export const isBookingKind = (kind: string): kind is BookingKind => (BOOKING_KINDS as readonly string[]).includes(kind);

export type Variant = "day" | "near" | "full" | "taken" | "retry" | "closed" | "reception" | "no_consent" | "declined" | "no_appt" | "not_found" | "change";
export type BookingPayload = {
  v?: Variant;
  greet?: boolean;
  /** AAAA-MM-DD pedido. */
  date?: string | null;
  slots?: { idx: number; starts_at: string }[];
  /** Se ofrece la lista de espera. */
  waitlist?: boolean;
  /** El paciente nuevo acaba de autorizar: se le avisa que quedó registrado. */
  registered?: boolean;
  startsAt?: string;
  sessionId?: string;
  waitlistId?: string;
  /** Sedes a elegir, en el orden en que se numeran. */
  branches?: BranchLine[];
  /** Sede recién cambiada de una cita (en modo prueba la cita no la tiene). */
  branchId?: string;
  /** Fase 5.2: respuesta final del asistente (kind `ai_reply`). */
  text?: string;
};
/** `name`: a quién se escribe. `about`: el paciente, si se escribe a su representante. `doc`: ya enmascarado. */
export type BookingVars = BookingPayload & { name?: string; sex?: string | null; about?: string; doc?: string; clinic: string; clinicPhone?: string | null; now: Date; branch?: BranchLine };

const fmtDay = new Intl.DateTimeFormat("es-VE", { timeZone: "America/Caracas", weekday: "long", day: "2-digit", month: "2-digit" });
const oneDot = (text: string) => text.replace(/([ap]\.\s?m\.\*?)\./g, "$1");

export function renderBooking(kind: BookingKind, v: BookingVars): string {
  if (kind === "ai_reply") return v.text ?? "";
  return oneDot(compose(kind, v));
}

function compose(kind: Exclude<BookingKind, "ai_reply">, v: BookingVars): string {
  const name = fullName(v.name);
  const about = fullName(v.about);
  const title = courtesyTitle(v.sex);
  const who = name ? `, ${title}*${name}*` : "";
  const hello = v.greet ? `${greeting(v.now)}${who}.` : "";
  const block = (...parts: string[]) => parts.filter(Boolean).join("\n\n");
  const bye = `*${v.clinic}*`;
  const date = v.date ? fmtDay.format(new Date(instant(v.date, "12:00"))) : "";
  const theDay = v.date === dayKey(v.now) ? `hoy, ${date}` : `el ${date}`;
  const list = slotList(v.slots ?? []);
  const count = v.slots?.length ?? 0;
  const range = count > 1 ? `*1*–*${count}*` : "*1*";
  const answer = `Responda con el número de la opción (${range}), o indíquenos qué otro día prefiere.`;
  const at = v.startsAt ? new Date(v.startsAt) : null;

  switch (kind) {
    case "booking_ask_name":
      return v.v === "retry"
        ? block("Disculpe, ¿sería tan amable de indicarnos su *nombre y apellido*?", bye)
        : block(v.greet ? `${greeting(v.now)}. Con mucho gusto le ayudamos a agendar su cita.` : "Con mucho gusto le ayudamos a agendar su cita.",
          "Para comenzar, ¿sería tan amable de indicarnos su *nombre y apellido*?", bye);
    case "booking_ask_doc":
      return v.v === "retry"
        ? block("Disculpe, ese número no parece completo. Por favor, escriba su *cédula o pasaporte* (por ejemplo, V-12345678).", bye)
        : block(`Gracias${name ? `, *${name}*` : ""}. Ahora, ¿sería tan amable de indicarnos su número de *cédula o pasaporte*?`, bye);
    case "booking_ask_consent":
      return block(`${v.v === "retry" ? "Disculpe, para continuar necesitamos su respuesta. " : "Muchas gracias. "}¿Nos autoriza a enviarle recordatorios y confirmaciones de sus citas por este número de WhatsApp?`,
        "Responda *SI* o *NO*.", bye);
    case "booking_slots": {
      // Al iniciar va junto al saludo; en una repregunta se responde sin volver a saludar.
      const opening = v.greet ? `${hello} Con mucho gusto le ayudamos.` : "";
      const cordial = v.greet ? "" : "Con mucho gusto. ";
      const askedDay = v.date === dayKey(v.now) ? `hoy, *${date}*` : `el *${date}*`;
      const intro = {
        day: `${v.registered ? "" : cordial}Para ${askedDay} tenemos disponibilidad en estos horarios:`,
        near: `${cordial}Estos son los horarios disponibles más próximos:`,
        full: `Lamentamos informarle que para ${askedDay} ya no tenemos disponibilidad. Le ofrecemos las opciones más cercanas:`,
        taken: "Disculpe, ese horario acaba de ocuparse. Estos son los horarios disponibles ahora:",
      }[(v.v ?? "near") as "day" | "near" | "full" | "taken"];
      const wait = v.waitlist
        ? `Si prefiere ${theDay}, responda *ESPERA*${count === 3 ? " (o *4*)" : ""} para anotarse en la lista de espera y le avisaremos por este medio si alguien cancela.`
        : "";
      return block(opening, v.registered ? "Muchas gracias, su registro quedó listo." : "", about ? `Horarios para la cita de *${about}*.` : "", intro, list, answer, wait, "Si no desea reservar, responda *0*.", bye);
    }
    case "booking_ask_branch": {
      const options = (v.branches ?? []).map((b, i) => [`*${i + 1}* ${branchTitle(b.name)}`, b.address?.trim()].filter(Boolean).join("\n")).join("\n");
      const change = v.v === "change";
      return block(v.v === "retry" ? "Disculpe, no logramos identificar la sede." : "",
        change ? "Con mucho gusto. ¿A cuál de nuestras sedes desea cambiar su cita?" : "Con mucho gusto. Antes de confirmar, ¿en cuál de nuestras sedes prefiere atenderse?",
        options, `Responda con el número de la opción. ${change ? "Si prefiere dejarla como está" : "Si no desea reservar"}, responda *0*.`, bye);
    }
    case "booking_confirmed": {
      if (v.v === "change") return block(`Listo${name ? `, *${name}*` : ""}. Actualizamos la sede ${about ? `de la cita de *${about}*` : "de su cita"}:`, at ? card(at, v.doc, v.branch) : "", `¡Le esperamos!\n${bye}`);
      const opening = `¡Excelente${name ? `, *${name}*` : ""}!`;
      const appt = about ? `La cita de *${about}*` : "Su cita";
      return block(`${opening} ${appt} ha quedado *confirmada*.`, at ? card(at, v.doc, v.branch) : "", "Será un placer atenderle.", `¡Le esperamos!\n${bye}`);
    }
    case "booking_canceled": {
      if (v.v === "reception") return block(hello, "Hemos recibido su solicitud de cita. Nuestro equipo de recepción le confirmará por este medio.", bye);
      if (v.v === "no_consent") return block("Entendido, respetamos su decisión: no le enviaremos recordatorios automáticos.",
        `Para coordinar su cita, por favor comuníquese con recepción${v.clinicPhone ? ` al ${v.clinicPhone}` : ""}.`, bye);
      if (v.v === "declined") return block("Entendido, dejamos pasar ese horario. Si desea otra fecha, con gusto le atendemos por este medio.", bye);
      return block("Entendido, no reservamos ninguna cita. Cuando lo desee, con gusto le atendemos por este medio.", bye);
    }
    case "gestion_info": {
      if (v.v === "no_appt") return block(hello, `No registramos citas próximas programadas${about ? ` para *${about}*` : ""}.`,
        "Si lo desea, indíquenos para qué día le gustaría agendar una nueva cita y con gusto le ayudamos.", bye);
      if (v.v === "not_found") return block(hello, "No encontramos una cita asociada a este número.",
        "Si fue registrada con otro teléfono, o si desea agendar una nueva, con gusto le ayudamos por este medio.", bye);
      return block(hello, "Hemos recibido su solicitud sobre su cita. Nuestro equipo de recepción le atenderá por este medio.", bye);
    }
    case "waitlist_joined":
      return block(`Con mucho gusto, quedó en la lista de espera para ${theDay}. Le avisaremos por este medio si alguien cancela.`, bye);
    case "waitlist_offer":
      return block(hello, `Se liberó un horario para el día que nos pidió${about ? ` para la cita de *${about}*` : ""}:`, at ? card(at) : "",
        "Responda *SI* para reservarlo o *NO* para dejarlo pasar. Le guardamos este aviso por 45 minutos.", bye);
    case "waitlist_taken":
      return count
        ? block("Disculpe, ese horario ya no está disponible. Estas son las opciones más cercanas:", list, answer, "Si no desea reservar, responda *0*.", bye)
        : block("Disculpe, ese horario ya no está disponible. Si desea otra fecha, con gusto le atendemos por este medio.", bye);
  }
}
