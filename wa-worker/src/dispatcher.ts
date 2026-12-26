// Despachador de la cola saliente de recordatorios para UN consultorio por vez (cada uno con su cola y topes).
// Dry-run por defecto: se registra el envío simulado y NO se transmite nada por WhatsApp.
import { humanPauseMs, remainingQuota, veDayStart, withinWindow } from "./limits.js";
import { isBookingKind, renderBooking } from "./booking-messages.js";
import { renderMessage } from "./messages.js";
import type { OutboundJob, SessionRow, Store } from "./store.js";

export interface Sender {
  /** Envía texto a un número (solo dígitos, 58…). Devuelve id del proveedor. Lanza Error con código corto si falla. */
  sendText(clinicId: string, phone: string, text: string): Promise<{ id: string | null }>;
  isConnected(clinicId: string): boolean;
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
    const job = await store.claimNext(clinicId, deps.now());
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
    const text = buildText(job, deps.now());
    if (dry) {
      await store.markSimulated(job);
      result.simulated++;
      didSend = true;
      log("dry_run_send", { clinic: clinicId, outbound: job.id, kind: job.kind, chars: text.length });
      continue;
    }
    let sent: { id: string | null };
    try {
      sent = await sender.sendText(clinicId, job.to_phone, text);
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
      return result; // un fallo detiene este ciclo; el próximo reintenta con la espera de la fila
    }
    // El mensaje YA salió: si falla la anotación no se reintenta (la fila queda 'sending' y luego 'failed').
    failures.delete(clinicId);
    result.sent++;
    didSend = true;
    try {
      await store.markSent(job, sent.id);
    } catch {
      log("mark_sent_error", { clinic: clinicId, outbound: job.id });
      return result;
    }
    log("sent", { clinic: clinicId, outbound: job.id, kind: job.kind });
  }
}

export function buildText(job: OutboundJob, now: Date = new Date()): string {
  if (isBookingKind(job.kind)) return renderBooking(job.kind, { ...job.booking!, now });
  return renderMessage(job.kind, { name: job.name, about: job.about, doc: job.doc, clinic: job.clinic_name, startsAt: job.starts_at, now, offer: job.offer });
}

/** Solo códigos conocidos: el texto de un error podría traer un teléfono o datos de la sesión. */
function errorCode(error: unknown): string {
  const e = error as { message?: unknown; output?: { statusCode?: unknown } } | null;
  if (e?.message === "not_connected" || e?.message === "invalid_phone") return e.message;
  const status = e?.output?.statusCode;
  return typeof status === "number" && Number.isInteger(status) ? `wa_${status}` : "send_error";
}
