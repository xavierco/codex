// Controles anti-bloqueo: ventana horaria de Venezuela (America/Caracas, UTC-4 fijo, sin horario de verano),
// pausas humanas y topes. Funciones puras: el reloj y el azar se inyectan.
export const VE_OFFSET_HOURS = -4;
const HOUR = 3_600_000;
/** Recepción conversando a mano con un número: el asistente no se mete durante este lapso. */
export const MANUAL_MS = 30 * 60_000;

/** Pausa humana entre envíos: 8–20 s. */
export const PAUSE_MIN_MS = 8_000;
export const PAUSE_MAX_MS = 20_000;

export function humanPauseMs(random: () => number = Math.random): number {
  const r = Math.min(Math.max(random(), 0), 0.999999);
  return Math.floor(PAUSE_MIN_MS + r * (PAUSE_MAX_MS - PAUSE_MIN_MS + 1));
}

/** Hora (0–23) en Caracas. */
export function veHour(now: Date): number {
  return new Date(now.getTime() + VE_OFFSET_HOURS * HOUR).getUTCHours();
}

/** ¿Está dentro de la ventana [startHour, endHour) en hora de Venezuela? */
export function withinWindow(now: Date, startHour: number, endHour: number): boolean {
  const h = veHour(now);
  return h >= startHour && h < endHour;
}

/** Inicio (instante UTC) del día calendario de Caracas que contiene `now`. */
export function veDayStart(now: Date): Date {
  const local = new Date(now.getTime() + VE_OFFSET_HOURS * HOUR);
  const startLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  return new Date(startLocal - VE_OFFSET_HOURS * HOUR);
}

export type Caps = { maxPerHour: number; maxPerDay: number };

/** Cuántos envíos más se permiten ahora dado lo ya enviado en la última hora y en el día de Caracas. */
export function remainingQuota(caps: Caps, sentLastHour: number, sentToday: number): number {
  return Math.max(0, Math.min(caps.maxPerHour - sentLastHour, caps.maxPerDay - sentToday));
}
