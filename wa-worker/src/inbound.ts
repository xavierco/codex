// Manejo de mensajes entrantes. BAJA manda siempre. Fase 2 (0 % IA): un SI claro a un recordatorio reciente confirma;
// para cancelar hace falta CANCELAR (ante un «no» se pregunta primero); lo demás queda para revisión humana.
// El texto del paciente NUNCA se guarda ni se loguea: solo la intención normalizada.
import { parseBooking } from "./booking.js";
import { parseGestion } from "./gestion.js";
import { parseChoice, refusesReschedule } from "./choice.js";
import { classifyReply, isCourtesy, parseReply, replyDetail } from "./parser.js";
import type { Store } from "./store.js";

/** `at`: hora en que el paciente escribió (los atrasados llegan al volver la luz o el internet). */
export type InboundMessage = { id: string; phone: string; text: string; at?: Date };
export type InboundResult = { intent: string; optedOut: boolean; duplicate: boolean };

/** Lo que el clasificador de la Fase 2 no dio por claro no se anota como sí, no ni reprogramar. */
function intentOf(text: string): string {
  const reply = classifyReply(text);
  if (reply !== "unknown") return reply;
  const { intent } = parseReply(text);
  return intent === "confirm" || intent === "cancel" || intent === "reschedule" ? "unknown" : intent;
}

/** Cerebro opcional. "pass": no es asunto suyo (o falló) y sigue el flujo determinista. */
export type Brain = { handle(clinicId: string, msg: InboundMessage): Promise<"pass" | "duplicate" | "handled"> };
/** `onQueued`: pudo quedar una respuesta en cola para este teléfono; hay que enviarla ya. */
export type InboundOptions = { brain?: Brain; onQueued?: (clinicId: string, phone: string) => void };

export async function handleInbound(store: Store, clinicId: string, msg: InboundMessage, options: InboundOptions = {}): Promise<InboundResult> {
  const result = await route(store, clinicId, msg, options.brain);
  if (!result.duplicate) options.onQueued?.(clinicId, msg.phone);
  return result;
}

async function route(store: Store, clinicId: string, msg: InboundMessage, brain?: Brain): Promise<InboundResult> {
  const intent = intentOf(msg.text);
  const optOut = intent === "optout";
  // La BAJA se aplica primero (es idempotente): si algo falla después, no se pierde.
  if (optOut) await store.registerOptOut(clinicId, msg.phone);
  else {
    // La BAJA nunca llega a la IA. Si la IA falla por lo que sea, se sigue como siempre.
    const ai = brain ? await brain.handle(clinicId, msg).catch(() => "pass" as const) : "pass";
    if (ai !== "pass") return { intent: "ai", optedOut: false, duplicate: ai === "duplicate" };
    // Agradecimientos y despedidas: se responden una sola vez y no van a revisión.
    if (isCourtesy(msg.text)) {
      const done = await store.applyCourtesy(clinicId, msg.id, msg.phone, msg.at ?? new Date(), classifyReply(msg.text) !== "unknown");
      if (done !== "pass") return { intent: "courtesy", optedOut: false, duplicate: done === "duplicate" };
    }
    const at = msg.at ?? new Date();
    // Las fechas relativas («mañana») se resuelven según cuándo escribió el paciente.
    const reply = { choice: parseChoice(msg.text, at), refusesReschedule: refusesReschedule(msg.text) };
    const applied = await store.applyReply(clinicId, msg.id, msg.phone, intent, at, replyDetail(msg.text), reply, parseBooking(msg.text, at), parseGestion(msg.text, at));
    if (applied !== "inactive") return { intent, optedOut: false, duplicate: applied === "duplicate" };
  }
  // Idempotencia por (clinic_id, id del mensaje).
  const fresh = await store.registerInbound(clinicId, msg.id, msg.phone, intent, !optOut);
  if (!fresh) return { intent, optedOut: false, duplicate: true };
  return { intent, optedOut: optOut, duplicate: false };
}
