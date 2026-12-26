import path from "node:path";

export type Config = { token: string | undefined; host: string; port: number; sessionsDir: string; databaseUrl: string | undefined; tickMs: number };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    token: env.WA_WORKER_TOKEN,
    host: env.WA_WORKER_HOST || "127.0.0.1",
    port: Number(env.WA_WORKER_PORT || 4010),
    sessionsDir: path.resolve(env.WA_SESSIONS_DIR || "sessions"),
    databaseUrl: env.DATABASE_URL,
    tickMs: Math.max(10_000, Number(env.WA_TICK_MS || 60_000)),
  };
}
