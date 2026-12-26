// Disponibilidad determinista (0 % IA) en America/Caracas (UTC-4 fijo). Funciones puras: reloj y agenda se inyectan.
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const STEP = 30 * 60_000;
/** Antelación mínima para ofrecer un horario. */
export const MIN_LEAD_MS = HOUR;
export const SEARCH_DAYS = 45;

/** Horario configurado en la app (clinics.hours). 0 = domingo. El descanso va vacío si se atiende corrido. */
export type Hours = { days: number[]; from: string; to: string; breakFrom: string; breakTo: string };
export type Range = { start: number; end: number };
export type Slot = { idx: number; starts_at: string; ends_at: string };
export type Agenda = { hours: Hours | null; busy: Range[]; minutes: number; now: Date; currentStart: Date };
export type OfferContext = "initial" | "date" | "date_full" | "taken";

export const dayKey = (t: number | Date) => new Date(+t - 4 * HOUR).toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
export const instant = (day: string, time: string) => Date.parse(`${day}T${time}:00-04:00`);

// Feriados nacionales: la misma lista que usa la agenda del panel (src/lib/schedule.ts).
const FIXED = ["01-01", "04-19", "05-01", "06-24", "07-05", "07-24", "10-12", "12-24", "12-25", "12-31"];
function easter(year: number): string {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  return `${year}-${String(month).padStart(2, "0")}-${String(((h + l - 7 * m + 114) % 31) + 1).padStart(2, "0")}`;
}
export function isHoliday(day: string): boolean {
  if (FIXED.includes(day.slice(5))) return true;
  const sunday = easter(Number(day.slice(0, 4)));
  return [-48, -47, -3, -2].some((offset) => addDays(sunday, offset) === day);
}

/** Tramos de atención del día: el horario configurado o, si no hay, L–V 8–12 y 14–18, sábado 8–12. */
function blocks(day: string, hours: Hours | null): [string, string][] {
  const wd = weekday(day);
  if (hours) {
    if (!hours.days.includes(wd)) return [];
    return hours.breakFrom && hours.breakTo ? [[hours.from, hours.breakFrom], [hours.breakTo, hours.to]] : [[hours.from, hours.to]];
  }
  if (wd === 0) return [];
  return wd === 6 ? [["08:00", "12:00"]] : [["08:00", "12:00"], ["14:00", "18:00"]];
}

/** Inicios libres de un día, cada 30 min desde el comienzo de cada tramo. */
export function daySlots(day: string, a: Agenda): number[] {
  if (isHoliday(day)) return [];
  const length = a.minutes * 60_000;
  const earliest = a.now.getTime() + MIN_LEAD_MS;
  const out: number[] = [];
  for (const [from, to] of blocks(day, a.hours)) {
    for (let at = instant(day, from); at + length <= instant(day, to); at += STEP) {
      if (at < earliest || at === a.currentStart.getTime()) continue;
      if (a.busy.some((r) => at < r.end && at + length > r.start)) continue;
      out.push(at);
    }
  }
  return out;
}

/** ¿Sigue libre (y dentro del horario) justo ese inicio? Sin la antelación mínima: ya se le ofreció. */
export function isFree(start: number, a: Agenda): boolean {
  return start > a.now.getTime() && daySlots(dayKey(start), { ...a, now: new Date(a.now.getTime() - MIN_LEAD_MS) }).includes(start);
}

const afternoon = (t: number) => new Date(t - 4 * HOUR).getUTCHours() >= 12;
/** Uno de la mañana y uno de la tarde si se puede; si no, los dos primeros. */
function twoOf(times: number[]): number[] {
  if (times.length <= 2) return times;
  const later = times.find((t) => afternoon(t) !== afternoon(times[0]));
  return [times[0], later ?? times[1]];
}

/** Modo (a): los más cercanos desde `from`, máximo 2 por día; si solo hay un día con cupo, los 4 primeros. */
export function nearest(a: Agenda, from = dayKey(a.now), max = 4): number[] {
  const picked: number[] = [], rest: number[] = [];
  for (let i = 0; i < SEARCH_DAYS && picked.length < max; i++) {
    const free = daySlots(addDays(from, i), a);
    const two = twoOf(free);
    picked.push(...two);
    rest.push(...free.filter((t) => !two.includes(t)));
  }
  const out = picked.slice(0, max);
  if (out.length < 3) out.push(...rest.slice(0, max - out.length));
  return out.sort((x, y) => x - y);
}

/** Hasta 4 horarios de un día, repartidos entre mañana y tarde. */
function ofDay(times: number[], max = 4): number[] {
  const am = times.filter((t) => !afternoon(t)), pm = times.filter(afternoon);
  const out = [...am.slice(0, 2), ...pm.slice(0, 2)];
  out.push(...times.filter((t) => !out.includes(t)).slice(0, max - out.length));
  return out.slice(0, max).sort((x, y) => x - y);
}

/** Propuesta: sin fecha, los más próximos; con fecha, los de ese día o, si no hay, desde el día siguiente. */
export function proposeSlots(a: Agenda, requested: string | null = null, max = 4): { context: OfferContext; slots: Slot[] } {
  let context: OfferContext = "initial";
  let times: number[];
  if (!requested) times = nearest(a, dayKey(a.now), max);
  else {
    times = ofDay(daySlots(requested, a), max);
    context = times.length ? "date" : "date_full";
    if (!times.length) times = nearest(a, addDays(requested, 1), max);
  }
  return {
    context,
    slots: times.map((t, i) => ({ idx: i + 1, starts_at: new Date(t).toISOString(), ends_at: new Date(t + a.minutes * 60_000).toISOString() })),
  };
}
