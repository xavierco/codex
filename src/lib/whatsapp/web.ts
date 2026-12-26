// «Conectar WhatsApp»: habla con wa-worker (API interna) en nombre de UN consultorio.
// El token (WA_WORKER_TOKEN) vive solo en el servidor. El clinic_id sale siempre del usuario autenticado, nunca de un formulario.
import { type User, UserError } from "@/lib/core";
import { sql } from "@/lib/db";
import { requireAdmin } from "@/lib/permisos";

export type WaState = "disconnected" | "qr" | "connected" | "paused" | "error";

export type WaWebView = {
  workerUp: boolean;
  state: WaState;
  phone: string | null;
  lastConnectedAt: string | null;
  enabled: boolean;
  dryRun: boolean;
  maxPerHour: number;
  maxPerDay: number;
  windowStart: number;
  windowEnd: number;
  lastError: string | null;
  qr: string | null;
  aiEnabled: boolean;
  aiKnowledge: string;
  aiDailyLimit: number;
  /** ¿El servicio de WhatsApp tiene la clave de Anthropic? Nunca su valor. null = no se pudo consultar. */
  aiKeyConfigured: boolean | null;
  aiTurnsToday: number;
  usePolls: boolean;
  disconnectedAt: string | null;
  disconnectReason: string | null;
  alertEmail: string;
};

type SessionRow = {
  state: WaState; phone: string | null; last_connected_at: Date | string | null; enabled: boolean; dry_run: boolean;
  max_per_hour: number; max_per_day: number; window_start_hour: number; window_end_hour: number; last_error: string | null;
  ai_enabled: boolean; ai_knowledge_base: string; ai_daily_limit: number;
  use_polls: boolean; disconnected_at: Date | string | null; disconnect_reason: string | null; alert_email: string | null;
};

const TIMEOUT_MS = 4_000;
const CLINIC_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function workerUrl(): string {
  return (process.env.WA_WORKER_URL || "http://127.0.0.1:4010").replace(/\/+$/, "");
}

type Call = { ok: true; data: Record<string, unknown> } | { ok: false; status: number };

/** Llamada al worker. Sin token configurado no se llama (el worker rechazaría todo). Nunca lanza. */
async function callWorker(clinicId: string, action: string, method: "GET" | "POST", body?: unknown): Promise<Call> {
  const token = process.env.WA_WORKER_TOKEN;
  if (!token || token.length < 16 || !CLINIC_RE.test(clinicId)) return { ok: false, status: 0 };
  try {
    const res = await fetch(`${workerUrl()}/clinics/${encodeURIComponent(clinicId)}/${action}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
      redirect: "error", // el token nunca se reenvía a otra dirección
    });
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, data: (await res.json()) as Record<string, unknown> };
  } catch {
    return { ok: false, status: 0 };
  }
}

const DEFAULT_VIEW: WaWebView = {
  workerUp: false, state: "disconnected", phone: null, lastConnectedAt: null, enabled: false, dryRun: true,
  maxPerHour: 25, maxPerDay: 120, windowStart: 8, windowEnd: 20, lastError: null, qr: null,
  aiEnabled: false, aiKnowledge: "", aiDailyLimit: 300, aiKeyConfigured: null, aiTurnsToday: 0,
  usePolls: true, disconnectedAt: null, disconnectReason: null, alertEmail: "",
};

/** Estado de la sesión de ESTE consultorio: lo guardado en la base más, si el worker responde, el QR vigente. */
export async function waWebView(user: User): Promise<WaWebView> {
  requireAdmin(user);
  const [row] = await sql<SessionRow>(
    `select state, phone, last_connected_at, enabled, dry_run, max_per_hour, max_per_day, window_start_hour, window_end_hour, last_error,
       ai_enabled, ai_knowledge_base, ai_daily_limit,
       use_polls, disconnected_at, disconnect_reason, alert_email
     from wa_sessions where clinic_id=$1`,
    [user.clinicId],
  );
  const view: WaWebView = row
    ? {
        ...DEFAULT_VIEW, state: row.state, phone: row.phone,
        lastConnectedAt: row.last_connected_at ? new Date(row.last_connected_at).toISOString() : null,
        enabled: row.enabled, dryRun: row.dry_run !== false, maxPerHour: row.max_per_hour, maxPerDay: row.max_per_day,
        windowStart: row.window_start_hour, windowEnd: row.window_end_hour, lastError: row.last_error,
        aiEnabled: row.ai_enabled, aiKnowledge: row.ai_knowledge_base, aiDailyLimit: row.ai_daily_limit,
        usePolls: row.use_polls !== false, disconnectReason: row.disconnect_reason, alertEmail: row.alert_email ?? "",
        disconnectedAt: row.disconnected_at ? new Date(row.disconnected_at).toISOString() : null,
      }
    : { ...DEFAULT_VIEW };
  const [usage] = await sql<{ turns: number }>(
    "select turns from wa_ai_usage where clinic_id=$1 and day=(now() at time zone 'America/Caracas')::date",
    [user.clinicId],
  );
  view.aiTurnsToday = usage?.turns ?? 0;
  const status = await callWorker(user.clinicId, "status", "GET");
  if (!status.ok) return view; // worker caído: se muestra lo guardado, con aviso
  view.workerUp = true;
  view.aiKeyConfigured = typeof status.data.ai_key === "boolean" ? status.data.ai_key : null;
  if (view.state === "qr") {
    const qr = await callWorker(user.clinicId, "qr", "GET");
    if (qr.ok && typeof qr.data.qr === "string" && qr.data.qr.startsWith("data:image/png;base64,")) view.qr = qr.data.qr;
  }
  return view;
}

const DOWN = "El servicio de WhatsApp no está disponible en este momento. Inténtalo de nuevo en unos minutos o avisa a soporte.";

async function command(user: User, action: "connect" | "regenerate-qr" | "disconnect", okMsg: string): Promise<string> {
  requireAdmin(user);
  const r = await callWorker(user.clinicId, action, "POST");
  if (r.ok) return okMsg;
  if (r.status === 409) throw new UserError("Este WhatsApp ya está conectado. Desconéctalo primero para vincular otro número.");
  throw new UserError(DOWN);
}

export const waConnect = (user: User) => command(user, "connect", "Listo. En unos segundos aparece el código QR.");
export const waRegenerateQr = (user: User) => command(user, "regenerate-qr", "Generando un código QR nuevo.");
export const waDisconnect = (user: User) => command(user, "disconnect", "WhatsApp desconectado.");

export async function waSetEnabled(user: User, enabled: boolean): Promise<string> {
  requireAdmin(user);
  const r = await callWorker(user.clinicId, "enabled", "POST", { enabled });
  if (!r.ok) {
    if (enabled) throw new UserError(DOWN);
    // Apagar es el freno: funciona aunque el servicio esté caído.
    await sql("update wa_sessions set enabled=false, updated_at=now() where clinic_id=$1", [user.clinicId]);
  }
  return enabled ? "Automatización activada." : "Automatización apagada.";
}

export const AI_KNOWLEDGE_MAX = 8_000;
export const AI_LIMIT_MAX = 5_000;

export async function waSetAi(user: User, input: { enabled: boolean; knowledge: string; dailyLimit: string }): Promise<string> {
  requireAdmin(user);
  const knowledge = input.knowledge.replace(/\r\n/g, "\n").trim();
  if (knowledge.length > AI_KNOWLEDGE_MAX) throw new UserError(`La ficha de conocimiento admite hasta ${AI_KNOWLEDGE_MAX} caracteres.`);
  const limit = input.dailyLimit.trim() === "" ? 300 : Number(input.dailyLimit);
  if (!Number.isInteger(limit) || limit < 0 || limit > AI_LIMIT_MAX) throw new UserError(`El límite diario debe ser un número entre 0 y ${AI_LIMIT_MAX}.`);
  await sql(
    `insert into wa_sessions (clinic_id, ai_enabled, ai_knowledge_base, ai_daily_limit) values ($1,$2,$3,$4)
     on conflict (clinic_id) do update set ai_enabled=$2, ai_knowledge_base=$3, ai_daily_limit=$4, updated_at=now()`,
    [user.clinicId, input.enabled, knowledge, limit],
  );
  return "Asistente IA guardado.";
}

export async function waSetOptions(user: User, input: { usePolls: boolean; alertEmail: string }): Promise<string> {
  requireAdmin(user);
  const email = input.alertEmail.trim().toLowerCase();
  if (email && (email.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/.test(email))) throw new UserError("Escribe un correo válido o déjalo vacío.");
  await sql(
    `insert into wa_sessions (clinic_id, use_polls, alert_email) values ($1,$2,$3)
     on conflict (clinic_id) do update set use_polls=$2, alert_email=$3, updated_at=now()`,
    [user.clinicId, input.usePolls, email || null],
  );
  return "Opciones de WhatsApp guardadas.";
}

/** Aviso del panel: automatización encendida y WhatsApp caído. Null = no hay nada que avisar. Para cualquier usuario del consultorio. */
export async function waAlert(user: User): Promise<{ since: string | null } | null> {
  const [row] = await sql<{ disconnected_at: Date | string | null }>(
    "select disconnected_at from wa_sessions where clinic_id=$1 and enabled and state <> 'connected'",
    [user.clinicId],
  );
  if (!row) return null;
  return { since: row.disconnected_at ? new Date(row.disconnected_at).toISOString() : null };
}
