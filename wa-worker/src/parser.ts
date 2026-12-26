/**
 * Parser determinista (0 % IA) de respuestas entrantes de pacientes. Solo reglas: normaliza mayúsculas, acentos,
 * signos, emojis de teclado y espacios, y reconoce un conjunto cerrado de palabras. Base de las Fases 2 y 3.
 */
export type Intent =
  | "confirm"     // SI / CONFIRMAR
  | "cancel"      // NO / CANCELAR
  | "reschedule"  // REPROGRAMAR
  | "optout"      // BAJA
  | "optin"       // ALTA
  | "menu_1" | "menu_2" | "menu_3" | "menu_0"
  | "unknown";

export function normalizeText(raw: string): string {
  return String(raw ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[\u20e3\ufe0f]/g, "") // keycap (1️⃣) → 1
    .replace(/[^a-z0-9ñ\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const WORDS: Record<string, Intent> = {
  si: "confirm", confirmar: "confirm", confirmo: "confirm", confirmada: "confirm", "si confirmo": "confirm", "si asistire": "confirm", ok: "confirm", vale: "confirm",
  no: "cancel", cancelar: "cancel", cancelo: "cancel", "no puedo": "cancel", "no podre ir": "cancel", "cancelar cita": "cancel",
  reprogramar: "reschedule", reprogramo: "reschedule", reagendar: "reschedule", "cambiar cita": "reschedule", "cambiar fecha": "reschedule",
  baja: "optout", stop: "optout", "dar de baja": "optout", "no me escriban mas": "optout", "dejar de recibir": "optout", "no quiero recibir mas": "optout",
  alta: "optin",
  "1": "menu_1", "2": "menu_2", "3": "menu_3", "0": "menu_0",
};

export type Parsed = { intent: Intent; normalized: string };

export function parseReply(text: string): Parsed {
  const normalized = normalizeText(text);
  return { intent: WORDS[normalized] ?? "unknown", normalized };
}

/** BAJA domina: si el texto empieza o contiene la palabra de baja como palabra completa, cuenta como baja. */
export function isOptOut(text: string): boolean {
  const n = normalizeText(text);
  if (WORDS[n] === "optout") return true;
  return /(^| )(baja|stop)( |$)/.test(n) || n.includes("no me escriban mas");
}

// ───────── Fase 2: clasificador de respuestas a un recordatorio (0 % IA) ─────────
// Regla de la casa: ante la duda, no se toca la cita. Solo cuenta un mensaje formado POR COMPLETO por frases
// conocidas (más saludos y cortesías), y todas del mismo sentido. Cualquier palabra de más = ambiguo.

export type ReplyClass = "confirm" | "cancel" | "reschedule" | "optout" | "unknown";

const CONFIRM_PHRASES = [
  "si", "sip", "confirmo", "confirmado", "confirmada", "confirmar", "confirmo la cita", "confirmo mi cita", "confirmo mi asistencia",
  "voy", "voy a ir", "voy a asistir", "alla estare", "ahi estare", "alli estare", "estare alla", "estare ahi", "estare alli",
  "asisto", "asistire", "claro", "claro que si", "por supuesto", "perfecto", "excelente", "listo", "ok", "oki", "okay", "vale", "dale",
  "de acuerdo", "esta bien", "muy bien", "de una", "con gusto", "asi es", "cuenten conmigo", "1",
];
// «voy a cancelar» queda fuera a propósito: en Venezuela y Colombia «cancelar» también es pagar.
const CANCEL_PHRASES = [
  "no", "nop", "claro que no", "no puedo", "no puedo ir", "no puedo asistir", "no podre", "no podre ir", "no podre asistir",
  "no voy", "no voy a ir", "no voy a asistir", "no voy a poder", "no voy a poder ir", "no voy a poder asistir", "no asistire", "no asisto",
  "no me es posible", "no me es posible ir", "no me es posible asistir", "a la cita",
  "cancelar", "cancelo", "cancela", "cancelen", "cancelenla", "cancelar cita", "cancelar la cita", "cancelar mi cita",
  "cancelo la cita", "cancelo mi cita", "cancelen la cita", "cancelen mi cita", "quiero cancelar la cita", "quiero cancelar mi cita",
  "necesito cancelar la cita", "necesito cancelar mi cita", "3",
];
const COURTESY_PHRASES = [
  "gracias", "muchas gracias", "mil gracias", "hola", "buenas", "buen dia", "buenos dias", "buenas tardes", "buenas noches", "feliz dia",
  "feliz tarde", "saludos", "por favor", "porfa", "porfavor", "doctor", "doctora", "dr", "dra", "senorita", "senora", "senor",
  "lo siento", "disculpe", "disculpa", "que pena",
];

type Kind = "confirm" | "cancel" | "courtesy";
const PHRASES = new Map<string, Kind>([
  ...CONFIRM_PHRASES.map((p) => [p, "confirm"] as const),
  ...CANCEL_PHRASES.map((p) => [p, "cancel"] as const),
  ...COURTESY_PHRASES.map((p) => [p, "courtesy"] as const),
]);
const MAX_PHRASE_WORDS = Math.max(...[...PHRASES.keys()].map((p) => p.split(" ").length));
const RESCHEDULE_RE = /\b(reprogram\w*|reagend\w*|pospon\w*|posterg\w*)\b|\b(cambi\w*|mover|correr) (la |mi |de )?(cita|fecha|hora|dia)\b|\b(otra (fecha|hora)|otro dia)\b/;
/** 👎 ❌ 🚫 ✖: se borran al normalizar, así que un «ok 👎» se revisa aquí. */
const NEGATIVE_EMOJI = /[\u{1F44E}\u274C\u{1F6AB}\u2716]/u;

/** «siii», «nooo» → «si», «no». */
const squeeze = (normalized: string) => normalized.replace(/\bsi{2,}\b/g, "si").replace(/\bno{2,}\b/g, "no");

/** Parte el mensaje en frases conocidas (la más larga primero); null si sobra una palabra. */
function splitPhrases(normalized: string): string[] | null {
  const words = normalized.split(" ").filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < words.length; ) {
    let size = Math.min(MAX_PHRASE_WORDS, words.length - i);
    while (size > 0 && !PHRASES.has(words.slice(i, i + size).join(" "))) size--;
    if (!size) return null;
    out.push(words.slice(i, i + size).join(" "));
    i += size;
  }
  return out;
}

/** Cancelar sin lugar a dudas: la palabra CANCELAR (o la cita nombrada), sola o precedida de «sí». */
const EXPLICIT_CANCEL = new Set([
  "cancelar", "cancelar cita", "cancelar la cita", "cancelar mi cita", "cancelo la cita", "cancelo mi cita",
  "cancelen la cita", "cancelen mi cita", "quiero cancelar la cita", "quiero cancelar mi cita",
  "necesito cancelar la cita", "necesito cancelar mi cita",
]);
function isExplicitCancel(normalized: string): boolean {
  const phrases = splitPhrases(normalized);
  return !!phrases && phrases.some((p) => EXPLICIT_CANCEL.has(p))
    && phrases.every((p) => EXPLICIT_CANCEL.has(p) || p === "si" || PHRASES.get(p) === "courtesy");
}
const KEEP_RE = /^(no )+((quiero|deseo|vayan a) )?(la )?cancel\w*/;
/** Respuestas que solo quieren decir «asistiré»; «sí», «ok» o «listo» pueden estar contestando otra cosa. */
const EXPLICIT_CONFIRM = new Set([
  "confirmo", "confirmado", "confirmada", "confirmar", "confirmo la cita", "confirmo mi cita", "confirmo mi asistencia",
  "voy", "voy a ir", "voy a asistir", "alla estare", "ahi estare", "alli estare", "estare alla", "estare ahi", "estare alli",
  "asisto", "asistire", "cuenten conmigo", "1",
]);

/**
 * Fuerza de la respuesta. "explicit": CANCELAR o una confirmación inequívoca. "keep": un «no» suelto o «no cancelar»
 * (ante la pregunta «¿seguro que deseas cancelar?» significa que la cita se mantiene). "plain": todo lo demás.
 */
export type ReplyDetail = "explicit" | "keep" | "plain";
export function replyDetail(text: string): ReplyDetail {
  const reply = classifyReply(text);
  if (reply === "optout" || reply === "reschedule" || /[?¿]/.test(String(text ?? ""))) return "plain";
  const normalized = squeeze(normalizeText(text));
  if (KEEP_RE.test(normalized)) return "keep";
  const phrases = splitPhrases(normalized);
  if (!phrases) return "plain";
  if (reply === "cancel") {
    if (isExplicitCancel(normalized)) return "explicit";
    return phrases.every((p) => p === "no" || p === "nop" || PHRASES.get(p) === "courtesy") ? "keep" : "plain";
  }
  return reply === "confirm" && phrases.some((p) => EXPLICIT_CONFIRM.has(p)) ? "explicit" : "plain";
}

export function classifyReply(text: string): ReplyClass {
  if (isOptOut(text)) return "optout";
  const normalized = normalizeText(text);
  if (RESCHEDULE_RE.test(normalized) || normalized === "2") return "reschedule";
  if (/[?¿]/.test(String(text ?? ""))) return "unknown"; // una pregunta no es una respuesta
  const squeezed = squeeze(normalized);
  if (KEEP_RE.test(squeezed)) return "unknown"; // «no cancelar»: jamás es una cancelación
  if (isExplicitCancel(squeezed)) return "cancel"; // «sí, cancelar» no es una mezcla de sí y no
  const phrases = splitPhrases(squeezed);
  if (!phrases) return "unknown";
  const found = new Set<Kind>();
  for (const phrase of phrases) {
    // «a la cita» solo completa una negación («no puedo asistir a la cita»).
    if (phrase === "a la cita" && !found.has("cancel")) return "unknown";
    found.add(PHRASES.get(phrase)!);
  }
  if (found.has("confirm") === found.has("cancel")) return "unknown"; // nada, o las dos cosas
  if (found.has("cancel")) return "cancel";
  return NEGATIVE_EMOJI.test(text) ? "unknown" : "confirm";
}

// ───────── Cortesía: agradecimientos y despedidas (0 % IA) ─────────
// Mismo criterio de la casa: el mensaje COMPLETO debe ser cortesía. Una palabra de más o una pregunta = revisión.

const THANKS_PHRASES = [
  "gracias", "muchas gracias", "mucha gracias", "muchisimas gracias", "mil gracias", "se lo agradezco", "se le agradece",
  "agradecido", "agradecida", "muy agradecido", "muy agradecida", "muy amable", "muy amables", "bendiciones", "amen",
  "dios le bendiga", "dios la bendiga", "dios lo bendiga", "dios los bendiga", "dios te bendiga",
  "feliz dia", "feliz tarde", "feliz noche", "feliz fin de semana", "igualmente", "igual para usted", "saludos",
  "que tenga buen dia", "que tenga un buen dia", "que tenga feliz dia", "que tenga un feliz dia", "que tenga excelente dia",
  "que tenga un excelente dia", "que tenga buena tarde", "que tenga una buena tarde", "que tenga feliz tarde",
  "que tenga una feliz tarde", "que tenga buena noche", "que tenga una buena noche", "que tenga feliz noche",
  "que tenga una feliz noche",
];
/** Acompañan, pero solas no son un agradecimiento. «sí», «no» y «claro» quedan fuera a propósito. */
const THANKS_FILLERS = [
  "ok", "oki", "okay", "okey", "vale", "listo", "perfecto", "excelente", "muy bien", "esta bien", "de acuerdo", "hola", "buenas",
  "buen dia", "buenos dias", "buenas tardes", "buenas noches", "doctor", "doctora", "dr", "dra", "senorita", "senora", "senor",
  "por todo", "por la atencion", "por avisar", "por el aviso", "por el recordatorio", "por la informacion",
  "a usted", "a ustedes", "para usted", "para ustedes", "tambien", "y",
];
const THANKS = new Set(THANKS_PHRASES);
const COURTESY_ALL = new Set([...THANKS_PHRASES, ...THANKS_FILLERS]);
const COURTESY_WORDS = Math.max(...[...COURTESY_ALL].map((p) => p.split(" ").length));
const COURTESY_MAX = 12;

export function isCourtesy(text: string): boolean {
  if (/[?¿]/.test(String(text ?? "")) || NEGATIVE_EMOJI.test(String(text ?? ""))) return false;
  const words = normalizeText(text).split(" ").filter(Boolean);
  if (!words.length || words.length > COURTESY_MAX) return false;
  // ¿Se puede partir entero en frases conocidas, con al menos una de agradecimiento o despedida?
  const seen = new Map<number, boolean>();
  const covers = (i: number, thanked: boolean): boolean => {
    if (i === words.length) return thanked;
    const key = i * 2 + Number(thanked);
    if (seen.has(key)) return seen.get(key)!;
    let ok = false;
    for (let n = Math.min(COURTESY_WORDS, words.length - i); n > 0 && !ok; n--) {
      const phrase = words.slice(i, i + n).join(" ");
      if (COURTESY_ALL.has(phrase)) ok = covers(i + n, thanked || THANKS.has(phrase));
    }
    seen.set(key, ok);
    return ok;
  };
  return covers(0, false);
}

export type CourtesyDecision = "pass" | "reply" | "silent";

/**
 * Qué hacer con un mensaje de cortesía. "pass": se trata como hoy (sin saliente del bot en 24 h, recepción escribiendo,
 * o el mensaje puede estar contestando un recordatorio o la pregunta de cancelar). "silent": anti-bucle, ni respuesta ni revisión.
 */
export function courtesyDecision(c: { lastKind: string | null; thanked: boolean; manual: boolean; answers: boolean }): CourtesyDecision {
  if (!c.lastKind || c.manual || c.lastKind === "ask_cancel") return "pass";
  // «ok gracias» tras un recordatorio confirma la cita, como siempre.
  if (c.answers && (c.lastKind === "r24" || c.lastKind === "r2")) return "pass";
  return c.thanked || c.lastKind === "ack_thanks" ? "silent" : "reply";
}
