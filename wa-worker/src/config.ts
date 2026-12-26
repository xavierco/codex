import path from "node:path";

export type Config = { token: string | undefined; host: string; port: number; sessionsDir: string; databaseUrl: string | undefined; tickMs: number;
  /** Fase 5.2: sin clave el worker funciona igual, sin IA. */
  anthropicApiKey: string; waAiModel: string; waAiTimeoutMs: number; composingMinMs: number; composingMaxMs: number;
};

const ms = (value: string | undefined, fallback: number) => {
  const n = Number(value || fallback);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const composingMinMs = ms(env.WA_INTERACTIVE_COMPOSING_MIN_MS, 800);
  return {
    anthropicApiKey: env.ANTHROPIC_API_KEY || "",
    waAiModel: env.WA_AI_MODEL || "claude-haiku-4-5-20251001",
    waAiTimeoutMs: ms(env.WA_AI_TIMEOUT_MS, 12_000) || 12_000,
    composingMinMs,
    composingMaxMs: Math.max(composingMinMs, ms(env.WA_INTERACTIVE_COMPOSING_MAX_MS, 1600)),
    token: env.WA_WORKER_TOKEN,
    host: env.WA_WORKER_HOST || "127.0.0.1",
    port: Number(env.WA_WORKER_PORT || 4010),
    sessionsDir: path.resolve(env.WA_SESSIONS_DIR || "sessions"),
    databaseUrl: env.DATABASE_URL,
    tickMs: Math.max(10_000, Number(env.WA_TICK_MS || 60_000)),
  };
}
