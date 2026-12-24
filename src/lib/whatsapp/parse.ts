/**
 * Lector defensivo del webhook de WhatsApp Cloud API. Nunca lanza; ignora lo que no entiende.
 * No conserva el texto libre de los mensajes: solo la intención normalizada.
 */
export type Intent = "confirm" | "camino" | "no" | "cancel" | "reprog" | "slot" | "stop" | "alta" | "unknown";

export type ParsedEvent =
  | { type: "message"; eventKey: string; from: string; contextWamid?: string; intent: Intent; buttonPayload?: string }
  | { type: "status"; eventKey: string; wamid: string; status: WaStatus; errorCode?: string; errorTitle?: string; ref?: string };

export type WaStatus = "sent" | "delivered" | "read" | "failed";

const STATUSES: readonly WaStatus[] = ["sent", "delivered", "read", "failed"];
const BUTTON_RE = /^o:([A-Za-z0-9-]{8,64}):(confirm|camino|cancel|no|reprog|stop)$/;
/** Fila de la lista de horas libres: `h:<id de wa_outbound>:<inicio en segundos>`. */
export const SLOT_RE = /^h:([A-Za-z0-9-]{8,64}):(\d{9,11})$/;
const BUTTON_ACTIONS: Record<string, Intent> = { confirm: "confirm", camino: "camino", cancel: "cancel", no: "no", reprog: "reprog", stop: "stop" };
const TEXT_INTENTS: Record<string, Intent> = {
  si: "confirm",
  no: "no",
  camino: "camino",
  "en camino": "camino",
  "estoy en camino": "camino",
  stop: "stop",
  baja: "stop",
  "dejar de recibir": "stop",
  "si asistire": "confirm",
  "no podre ir": "no",
  alta: "alta",
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);

export function normalizeText(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[.!?¡¿,;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function intentFromButton(payload: string): Intent | undefined {
  const m = BUTTON_RE.exec(payload);
  return m ? BUTTON_ACTIONS[m[2]] : undefined;
}

function parseMessage(msg: unknown, out: ParsedEvent[]) {
  if (!isObj(msg)) return;
  const id = str(msg.id);
  // Meta puede omitir `from` (usuarios con nombre de usuario, `from_user_id`): se emite con from vacío y el flujo lo marca para revisión.
  const from = str(msg.from) ?? "";
  if (!id) return;
  const contextWamid = isObj(msg.context) ? str(msg.context.id) : undefined;

  let intent: Intent = "unknown";
  let buttonPayload: string | undefined;
  const buttonCandidates = [isObj(msg.button) ? str(msg.button.payload) : undefined,
    isObj(msg.interactive) && isObj(msg.interactive.button_reply) ? str(msg.interactive.button_reply.id) : undefined];
  for (const candidate of buttonCandidates) {
    if (!candidate) continue;
    const fromButton = intentFromButton(candidate);
    if (fromButton) {
      intent = fromButton;
      buttonPayload = candidate;
      break;
    }
  }
  const listId = isObj(msg.interactive) && isObj(msg.interactive.list_reply) ? str(msg.interactive.list_reply.id) : undefined;
  if (intent === "unknown" && listId && SLOT_RE.test(listId)) {
    intent = "slot";
    buttonPayload = listId;
  }
  // Sin componentes de botón (WHATSAPP_TEMPLATE_BUTTONS apagado) Meta devuelve el texto del botón: nunca cancela solo.
  const typed = (isObj(msg.text) ? str(msg.text.body) : undefined) ?? (isObj(msg.button) ? str(msg.button.text) : undefined);
  if (intent === "unknown" && typed) intent = TEXT_INTENTS[normalizeText(typed)] ?? "unknown";

  out.push({
    type: "message",
    eventKey: id,
    from,
    ...(contextWamid ? { contextWamid } : {}),
    intent,
    ...(buttonPayload ? { buttonPayload } : {}),
  });
}

function parseStatus(st: unknown, out: ParsedEvent[]) {
  if (!isObj(st)) return;
  const wamid = str(st.id);
  // 'played' (audios reproducidos) se trata como 'read'; no existe un estado 'played' guardado.
  const raw = str(st.status);
  const status = (raw === "played" ? "read" : raw) as WaStatus | undefined;
  if (!wamid || !status || !STATUSES.includes(status)) return;
  const err = arr(st.errors).find(isObj);
  const errorCode = err && (str(err.code) ?? (typeof err.code === "number" ? String(err.code) : undefined));
  const errorTitle = err ? str(err.title) : undefined;
  out.push({
    type: "status",
    eventKey: `${wamid}:${status}`,
    wamid,
    status,
    ...(str(st.biz_opaque_callback_data) ? { ref: str(st.biz_opaque_callback_data) } : {}),
    ...(errorCode ? { errorCode } : {}),
    ...(errorTitle ? { errorTitle } : {}),
  });
}

export function parseInbound(payload: unknown): ParsedEvent[] {
  const out: ParsedEvent[] = [];
  try {
    if (!isObj(payload)) return out;
    for (const entry of arr(payload.entry)) {
      if (!isObj(entry)) continue;
      for (const change of arr(entry.changes)) {
        if (!isObj(change) || !isObj(change.value)) continue;
        for (const msg of arr(change.value.messages)) parseMessage(msg, out);
        for (const st of arr(change.value.statuses)) parseStatus(st, out);
      }
    }
  } catch {
    // Nunca lanza: lo que quede en `out` ya es válido.
  }
  return out;
}
