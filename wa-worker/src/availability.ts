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
export type Agenda = {
  hours: Hours | null; busy: Range[]; minutes: number; now: Date; currentStart: Date;
  /** Con varios médicos: lo ocupado de cada uno. Basta con que uno esté libre. */
  doctors?: Range[][];
};
/** Sin horario guardado rige el mismo del panel (DEFAULT_HOURS de src/lib/schedule.ts). */
export const DEFAULT_HOURS: Hours = { days: [1, 2, 3, 4, 5], from: "08:00", to: "17:00", breakFrom: "12:00", breakTo: "13:00" };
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

/** Tramos de atención del día según el horario configurado o el predeterminado del panel. */
function blocks(day: string, hours: Hours | null): [string, string][] {
  const h = hours ?? DEFAULT_HOURS;
  if (!h.days.includes(weekday(day))) return [];
  // Un descanso mal guardado no puede alargar la jornada: se recorta a la apertura y el cierre.
  const tramos: [string, string][] = h.breakFrom && h.breakTo && h.breakFrom < h.breakTo
    ? [[h.from, h.breakFrom < h.to ? h.breakFrom : h.to], [h.breakTo > h.from ? h.breakTo : h.from, h.to]]
    : [[h.from, h.to]];
  return tramos.filter(([from, to]) => from < to);
}

/** ¿El rato cae entero dentro del horario de atención (y no es feriado)? */
export function withinHours(start: number, end: number, hours: Hours | null): boolean {
  const day = dayKey(start);
  return !isHoliday(day) && blocks(day, hours).some(([from, to]) => start >= instant(day, from) && end <= instant(day, to));
}

export const overlaps = (ranges: Range[], start: number, end: number) => ranges.some((r) => start < r.end && end > r.start);
/** Ocupado para el paciente, o sin ningún médico libre. */
export const taken = (a: Pick<Agenda, "busy" | "doctors">, start: number, end: number) =>
  overlaps(a.busy, start, end) || (!!a.doctors?.length && a.doctors.every((d) => overlaps(d, start, end)));

/** Inicios libres de un día, cada 30 min desde el comienzo de cada tramo. */
export function daySlots(day: string, a: Agenda): number[] {
  if (isHoliday(day)) return [];
  const length = a.minutes * 60_000;
  const earliest = a.now.getTime() + MIN_LEAD_MS;
  const out: number[] = [];
  for (const [from, to] of blocks(day, a.hours)) {
    for (let at = instant(day, from); at + length <= instant(day, to); at += STEP) {
      if (at < earliest || at === a.currentStart.getTime()) continue;
      if (taken(a, at, at + length)) continue;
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
