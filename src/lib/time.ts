// Venezuela: UTC-4 todo el año, sin horario de verano.
export const TZ = "America/Caracas";
const OFFSET = "-04:00";

export function dateKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export function timeKey(date: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
}

export function isDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T12:00:00${OFFSET}`);
  return !Number.isNaN(d.getTime()) && dateKey(d) === value;
}

export function caracasInstant(day: string, time: string): Date | null {
  if (!isDateKey(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  return new Date(`${day}T${time}:00${OFFSET}`);
}

export function addDays(day: string, amount: number): string {
  const d = new Date(`${day}T12:00:00${OFFSET}`);
  d.setUTCDate(d.getUTCDate() + amount);
  return dateKey(d);
}

export function formatTime(date: Date): string {
  return new Intl.DateTimeFormat("es-VE", { timeZone: TZ, hour: "numeric", minute: "2-digit", hour12: true }).format(date);
}

export function formatDay(day: string): string {
  return new Intl.DateTimeFormat("es-VE", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" }).format(
    new Date(`${day}T12:00:00${OFFSET}`),
  );
}

export function formatDateTime(date: Date): string {
  return new Intl.DateTimeFormat("es-VE", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).format(date);
}

/** Fecha sin hora (columna date) en dd/mm/aaaa. */
export function formatDate(day: string): string {
  const [y, m, d] = day.split("-");
  return `${d}/${m}/${y}`;
}

export function ageOn(birthDate: string, today: string = dateKey()): number {
  const years = Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4));
  return today.slice(5) < birthDate.slice(5) ? years - 1 : years;
}
