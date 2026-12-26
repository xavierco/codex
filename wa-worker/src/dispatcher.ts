// Despachador de la cola saliente de recordatorios para UN consultorio por vez (cada uno con su cola y topes).
// Dry-run por defecto: se registra el envío simulado y NO se transmite nada por WhatsApp.
import { humanPauseMs, remainingQuota, veDayStart, withinWindow } from "./limits.js";
import { isBookingKind, renderBooking } from "./booking-messages.js";
import { KeyedQueue } from "./keyed-queue.js";
import { renderMessage } from "./messages.js";
import { newPollSecret, POLL_OPTIONS } from "./polls.js";
import type { OutboundJob, SessionRow, Store } from "./store.js";

export interface Sender {
  /** Envía texto a un número (solo dígitos, 58…). Devuelve id del proveedor. Lanza Error con código corto si falla. */
  sendText(clinicId: string, phone: string, text: string, options?: { composingMs: number }): Promise<{ id: string | null }>;
  isConnected(clinicId: string): boolean;
  /** Encuesta nativa bajo el recordatorio (opcional). */
  sendPoll?(clinicId: string, phone: string, secret: Uint8Array): Promise<{ id: string | null; chatJid: string }>;
}

export type Deps = {
  store: Store;
  sender: Sender;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
  log: (event: string, data: Record<string, string | number | boolean>) => void;
};

export type CycleResult = {
  clinicId: string;
  status: "busy" | "disabled" | "outside_window" | "cap_reached" | "not_connected" | "no_session" | "ran";
  simulated: number;
  sent: number;
  failed: number;
  skipped: number;
};

const FAILS_BEFORE_PAUSE = 3;
/** Fallos seguidos por consultorio (entre ciclos). Independiente por clinic_id. */
const failures = new Map<string, number>();
export const resetFailures = () => failures.clear();
const emptyResult = (clinicId: string, status: CycleResult["status"]): CycleResult => ({ clinicId, status, simulated: 0, sent: 0, failed: 0, skipped: 0 });

/** Ley de la casa: sin sesión explícitamente en dry_run=false NUNCA se transmite. */
export function isDryRun(session: Pick<SessionRow, "dry_run">): boolean {
  return session.dry_run !== false;
}

/** Un envío a la vez por chat, venga del ciclo de recordatorios o de una respuesta inmediata. */
const chats = new KeyedQueue();
const chatKey = (clinicId: string, phone: string) => `${clinicId}:${phone}`;
/** Chats con una respuesta interactiva en preparación: el ciclo de 60 s no les toma la cola (les metería la pausa de 8–20 s). */
const held = new Map<string, number>();
export function holdChat(clinicId: string, phone: string): () => void {
  const key = chatKey(clinicId, phone);
  held.set(key, (held.get(key) ?? 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const n = (held.get(key) ?? 1) - 1;
    if (n > 0) held.set(key, n); else held.delete(key);
  };
}
const heldPhones = (clinicId: string) => [...held.keys()].filter((k) => k.startsWith(`${clinicId}:`)).map((k) => k.slice(clinicId.length + 1));

/** Un solo ciclo a la vez por consultorio: dos ciclos solapados podrían pasarse de los topes. */
const running = new Set<string>();

export async function runCycle(clinicId: string, deps: Deps): Promise<CycleResult> {
  if (running.has(clinicId)) return emptyResult(clinicId, "busy");
  running.add(clinicId);
  try {
    return await cycle(clinicId, deps);
  } finally {
    running.delete(clinicId);
  }
}

async function cycle(clinicId: string, deps: Deps): Promise<CycleResult> {
  const { store, sender, sleep, random, log } = deps;
  let session = await store.getSession(clinicId);
  if (!session) return emptyResult(clinicId, "no_session");
  if (!session.enabled) return emptyResult(clinicId, "disabled");
  const dry = isDryRun(session);
  if (!dry && (session.state !== "connected" || !sender.isConnected(clinicId))) return emptyResult(clinicId, "not_connected");

  // Vencimientos de la lista de espera: antes de enviar, para que el aviso al siguiente salga en este mismo ciclo.
  try { await store.sweepWaitlist?.(clinicId, deps.now()); } catch { log("sweep_error", { clinic: clinicId }); }

  const result = emptyResult(clinicId, "ran");
  let didSend = false;
  for (;;) {
    const now = deps.now();
    if (!withinWindow(now, session.window_start_hour, session.window_end_hour)) {
      return result.simulated + result.sent === 0 ? emptyResult(clinicId, "outside_window") : result;
    }
    const sentHour = await store.countDispatched(clinicId, new Date(now.getTime() - 3_600_000));
    const sentDay = await store.countDispatched(clinicId, veDayStart(now));
    if (remainingQuota({ maxPerHour: session.max_per_hour, maxPerDay: session.max_per_day }, sentHour, sentDay) <= 0) {
      return result.simulated + result.sent === 0 ? emptyResult(clinicId, "cap_reached") : result;
    }
    const job = await store.claimNext(clinicId, deps.now(), { excludePhones: heldPhones(clinicId) });
    if (!job) return result;
    // Aislamiento: nunca se procesa una fila de otro consultorio, aunque el almacén la entregara por error.
    if (job.clinic_id !== clinicId) {
      await store.release(job);
      log("cross_clinic_blocked", { clinic: clinicId });
      return result;
    }
    // Pausa humana (8–20 s) entre un envío y el siguiente. Después se revalida todo (ventana, consentimiento, BAJA).
    if (didSend) {
      await sleep(humanPauseMs(random));
      // Durante la pausa pudieron apagar la automatización, volver a modo prueba o caerse la conexión.
      session = await store.getSession(clinicId);
      if (!session?.enabled || isDryRun(session) !== dry || !withinWindow(deps.now(), session.window_start_hour, session.window_end_hour) || (!dry && !sender.isConnected(clinicId))) {
        await store.release(job);
        return result;
      }
    }
    if (!(await store.stillAllowed(job, deps.now()))) {
      await store.markSkipped(job);
      result.skipped++;
      continue;
    }
    const outcome = await chats.run(chatKey(clinicId, job.to_phone), () => deliver(clinicId, job, dry, deps, result));
    if (outcome === "stop") return result;
    didSend = true;
  }
}

/** Transmite (o simula) una fila ya reclamada. "stop": el ciclo de este consultorio termina aquí. */
async function deliver(clinicId: string, job: OutboundJob, dry: boolean, deps: Deps, result: CycleResult, options?: { composingMs: number }): Promise<"sent" | "stop"> {
  const { store, sender, log } = deps;
  const text = buildText(job, deps.now());
  if (dry) {
    await store.markSimulated(job);
    result.simulated++;
    log("dry_run_send", { clinic: clinicId, outbound: job.id, kind: job.kind, chars: text.length });
    return "sent";
  }
  let sent: { id: string | null };
  try {
    sent = await sender.sendText(clinicId, job.to_phone, text, options);
  } catch (error) {
    const code = errorCode(error);
    const outcome = await store.markFailedOrRetry(job, code, deps.now());
    if (outcome === "failed") result.failed++;
    const n = (failures.get(clinicId) ?? 0) + 1;
    failures.set(clinicId, n);
    log("send_error", { clinic: clinicId, outbound: job.id, code });
    if (n >= FAILS_BEFORE_PAUSE) {
      // Freno automático: este consultorio queda pausado; los demás no se enteran.
      failures.delete(clinicId);
      await store.patchSession(clinicId, { state: "paused", enabled: false, last_error: "freno_automatico" });
    }
    return "stop"; // un fallo detiene este ciclo; el próximo reintenta con la espera de la fila
  }
  // El mensaje YA salió: si falla la anotación no se reintenta (la fila queda 'sending' y luego 'failed').
  failures.delete(clinicId);
  result.sent++;
  try {
    await store.markSent(job, sent.id);
  } catch {
    log("mark_sent_error", { clinic: clinicId, outbound: job.id });
    return "stop";
  }
  log("sent", { clinic: clinicId, outbound: job.id, kind: job.kind });
  await sendReminderPoll(clinicId, job, deps);
  return "sent";
}

/** El recordatorio de texto ya salió: si la encuesta falla se anota el código y no pasa nada más. */
async function sendReminderPoll(clinicId: string, job: OutboundJob, deps: Deps) {
  const { store, sender, log } = deps;
  if ((job.kind !== "r24" && job.kind !== "r2") || !job.appointment_id || !sender.sendPoll || !store.savePoll) return;
  try {
    if ((await store.getSession(clinicId))?.use_polls !== true) return;
    const secret = newPollSecret();
    const sent = await sender.sendPoll(clinicId, job.to_phone, secret);
    if (!sent.id) return;
    await store.savePoll({
      clinicId, waMessageId: sent.id, chatJid: sent.chatJid, phone: job.to_phone, appointmentId: job.appointment_id,
      secretB64: Buffer.from(secret).toString("base64"), options: [...POLL_OPTIONS],
    });
  } catch (error) {
    log("poll_error", { clinic: clinicId, outbound: job.id, code: errorCode(error) });
  }
}

/**
 * Respuesta a quien acaba de escribir: sale ya, sin ventana horaria ni pausa humana (solo «escribiendo…» corto).
 * Siguen valiendo encendido, modo prueba, conexión, topes, BAJA y consentimiento. Los recordatorios nunca salen por aquí.
 */
export function runInteractive(clinicId: string, phone: string, deps: Deps, composing: { minMs: number; maxMs: number }): Promise<CycleResult> {
  return chats.run(chatKey(clinicId, phone), async () => {
    const { store, sender, random, log } = deps;
    const result = emptyResult(clinicId, "ran");
    for (;;) {
      const session = await store.getSession(clinicId);
      if (!session) return emptyResult(clinicId, "no_session");
      if (!session.enabled) return emptyResult(clinicId, "disabled");
      const dry = isDryRun(session);
      if (!dry && (session.state !== "connected" || !sender.isConnected(clinicId))) return emptyResult(clinicId, "not_connected");
      const now = deps.now();
      const sentHour = await store.countDispatched(clinicId, new Date(now.getTime() - 3_600_000));
      const sentDay = await store.countDispatched(clinicId, veDayStart(now));
      if (remainingQuota({ maxPerHour: session.max_per_hour, maxPerDay: session.max_per_day }, sentHour, sentDay) <= 0) {
        return result.simulated + result.sent === 0 ? emptyResult(clinicId, "cap_reached") : result;
      }
      const job = await store.claimNext(clinicId, now, { phone });
      if (!job) return result;
      if (job.clinic_id !== clinicId || job.to_phone !== phone) {
        await store.release(job);
        log("cross_clinic_blocked", { clinic: clinicId });
        return result;
      }
      if (!(await store.stillAllowed(job, deps.now()))) {
        await store.markSkipped(job);
        result.skipped++;
        continue;
      }
      const composingMs = composing.minMs + Math.floor(random() * (composing.maxMs - composing.minMs + 1));
      if ((await deliver(clinicId, job, dry, deps, result, { composingMs })) === "stop") return result;
    }
  });
}

export function buildText(job: OutboundJob, now: Date = new Date()): string {
  if (isBookingKind(job.kind)) return renderBooking(job.kind, { ...job.booking!, now });
  const later = job.gestion?.later ? new Date(job.gestion.later) : undefined;
  return renderMessage(job.kind, {
    ...job.gestion, later, sex: job.sex, confirmed: job.confirmed,
    name: job.name, about: job.about, doc: job.doc, clinic: job.clinic_name, startsAt: job.starts_at, now, offer: job.offer, branch: job.branch,
  });
}

/** Solo códigos conocidos: el texto de un error podría traer un teléfono o datos de la sesión. */
function errorCode(error: unknown): string {
  const e = error as { message?: unknown; output?: { statusCode?: unknown } } | null;
  if (e?.message === "not_connected" || e?.message === "invalid_phone") return e.message;
  const status = e?.output?.statusCode;
  return typeof status === "number" && Number.isInteger(status) ? `wa_${status}` : "send_error";
}
