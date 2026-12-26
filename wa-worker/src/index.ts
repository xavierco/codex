// Arranque del worker. Fase 1: sesiones por consultorio + despachador (dry-run por defecto).
import { existsSync, readdirSync } from "node:fs";
import { isValidClinicId } from "./clinic-id.js";
import { createBrain } from "./ai-brain.js";
import { holdChat, runCycle, runInteractive, type Deps } from "./dispatcher.js";
import { baileysFactory } from "./baileys-factory.js";
import { loadConfig } from "./config.js";
import { createApi } from "./server.js";
import { SessionManager } from "./sessions.js";
import { PgStore } from "./store.js";

process.umask(0o077); // archivos de sesión solo para el dueño del proceso

const log = (event: string, data: Record<string, string | number | boolean>) => console.log(JSON.stringify({ t: new Date().toISOString(), event, ...data }));
process.on("unhandledRejection", () => log("unhandled_rejection", {}));
// Sin pila ni mensaje: podrían traer datos de la sesión.
process.on("uncaughtException", () => { log("uncaught_exception", {}); process.exit(1); });
const cfg = loadConfig();
if (!cfg.databaseUrl) { console.error("Falta DATABASE_URL (PostgreSQL de Citadent)."); process.exit(1); }
if (!cfg.token || cfg.token.length < 16) console.error("WA_WORKER_TOKEN ausente o corto (<16): la API rechazará TODAS las peticiones.");

const store = PgStore.fromEnv(cfg.databaseUrl);
const alone = await store.lockSingleInstance(() => { log("db_lock_lost", {}); process.exit(1); }).catch(() => null);
if (alone !== true) {
  console.error(alone === null ? "No se pudo conectar a la base de datos." : "Ya hay otro wa-worker corriendo sobre esta base.");
  process.exit(1);
}
const brain = cfg.anthropicApiKey
  ? createBrain({ store, apiKey: cfg.anthropicApiKey, model: cfg.waAiModel, timeoutMs: cfg.waAiTimeoutMs, log })
  : undefined;
const composing = { minMs: cfg.composingMinMs, maxMs: cfg.composingMaxMs };
const manager: SessionManager = new SessionManager({
  store, root: cfg.sessionsDir, factory: baileysFactory(store), log, brain,
  replies: { hold: holdChat, dispatch: (clinicId, phone) => runInteractive(clinicId, phone, deps, composing) },
});
const deps: Deps = { store, sender: manager, now: () => new Date(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)), random: Math.random, log };

const server = createApi({ token: cfg.token, manager, store, aiKeyConfigured: !!cfg.anthropicApiKey });
server.listen(cfg.port, cfg.host, () => log("api_listening", { host: cfg.host, port: cfg.port }));

const busy = new Set<string>();
async function tick() {
  let clinics: string[] = [];
  try { clinics = await store.listEnabledClinics(); } catch { log("tick_db_error", {}); return; }
  // Cada consultorio corre su propio ciclo (con su cola y sus topes); un fallo no afecta a los demás.
  await Promise.all(clinics.map(async (clinicId, i) => {
    if (busy.has(clinicId)) return;
    busy.add(clinicId);
    try {
      await deps.sleep(i * 1000 + Math.floor(Math.random() * 10_000)); // desfase para no disparar todos a la vez
      const r = await runCycle(clinicId, deps);
      if (r.simulated + r.sent + r.failed > 0) log("cycle", { clinic: clinicId, status: r.status, simulated: r.simulated, sent: r.sent, failed: r.failed });
    } catch { log("cycle_error", { clinic: clinicId }); } finally { busy.delete(clinicId); }
  }));
}
setInterval(() => void tick(), cfg.tickMs);

// Reanuda sesiones ya vinculadas (con credenciales en disco), de forma escalonada.
void (async () => {
  try {
    const rows = existsSync(cfg.sessionsDir) ? readdirSync(cfg.sessionsDir).filter(isValidClinicId) : [];
    for (const id of rows) { await manager.resumeIfPaired(id).catch(() => log("resume_error", { clinic: id })); await deps.sleep(2000); }
  } catch { log("resume_db_error", {}); }
})();

const stop = async () => { server.close(); await manager.shutdown(); await store.close(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
