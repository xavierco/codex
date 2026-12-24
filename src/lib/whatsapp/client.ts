// Cliente de la WhatsApp Cloud API. Nunca registra token, payload ni teléfonos.
import { randomBytes } from "node:crypto";
import type { TemplatePayload } from "./templates";

export type SendResult =
  | { ok: true; wamid: string }
  | { ok: false; kind: "transient" | "permanent" | "auth" | "disabled"; code?: string; title?: string; incierto?: boolean }; // incierto: no se sabe si salió

const TIMEOUT_MS = 10_000;
const AUTH_CODES = new Set(["190", "131031"]);
const TRANSIENT_CODES = new Set(["130429", "131056", "131000"]);
const PERMANENT_CODES = new Set([
  "131026", "132000", "132001", "132005", "132007", "132012", "132015", "132016",
  "131047", "131049", "131051", "131052", "131053",
]);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function classify(status: number, code: string | undefined): "transient" | "permanent" | "auth" {
  if ((code !== undefined && AUTH_CODES.has(code)) || status === 401 || status === 403) return "auth";
  if (code !== undefined && TRANSIENT_CODES.has(code)) return "transient";
  if (status === 429 || status >= 500) return "transient";
  if (code !== undefined && PERMANENT_CODES.has(code)) return "permanent";
  return "permanent"; // Código desconocido: no reintentar.
}

/** Mensaje libre (texto o lista): Meta solo lo admite dentro de las 24 h desde que escribió el paciente. */
export type SessionPayload = { messaging_product: "whatsapp"; to: string } & (
  | { type: "text"; text: { body: string } }
  | {
      type: "interactive";
      interactive: {
        type: "list";
        body: { text: string };
        action: { button: string; sections: { rows: { id: string; title: string; description: string }[] }[] };
      };
    }
);

/** Envía una plantilla o un mensaje de sesión. En dryrun (por defecto) no toca la red. */
export async function sendTemplate(payload: TemplatePayload | SessionPayload): Promise<SendResult> {
  const mode = process.env.WHATSAPP_MODE ?? "dryrun";
  if (mode !== "live") return { ok: true, wamid: `dryrun-${randomBytes(8).toString("hex")}` };

  const token = process.env.WHATSAPP_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_ID;
  if (!token || !phoneId) return { ok: false, kind: "disabled" };
  const ver = process.env.WHATSAPP_GRAPH_VERSION || "v21.0";
  const url = `https://graph.facebook.com/${ver}/${encodeURIComponent(phoneId)}/messages`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch {
      return { ok: false, kind: "transient", incierto: true };
    }

    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    const body = isRecord(data) ? data : {};

    if (res.ok) {
      const first = Array.isArray(body.messages) ? body.messages[0] : undefined;
      if (isRecord(first) && typeof first.id === "string" && first.id.length > 0) {
        return { ok: true, wamid: first.id };
      }
      return { ok: false, kind: "transient", incierto: true };
    }

    const err = isRecord(body.error) ? body.error : undefined;
    const code = err && err.code !== undefined && err.code !== null ? String(err.code) : undefined;
    const title =
      err && typeof err.title === "string" ? err.title : err && typeof err.message === "string" ? err.message : undefined;
    return {
      ok: false,
      kind: classify(res.status, code),
      ...(code !== undefined ? { code } : {}),
      ...(title !== undefined ? { title } : {}),
    };
  } finally {
    clearTimeout(timer);
  }
}
