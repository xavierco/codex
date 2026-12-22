import { audit, requireDentist, User, UserError } from "./core";
import { sql, transaction } from "./db";
import { BUSY } from "./statuses";
import { addDays, caracasInstant, dateKey, timeKey } from "./time";

/** days: 0 = domingo … 6 = sábado. El descanso va vacío si se atiende corrido. */
export type Hours = { days: number[]; from: string; to: string; breakFrom: string; breakTo: string };
export const DEFAULT_HOURS: Hours = { days: [1, 2, 3, 4, 5], from: "08:00", to: "17:00", breakFrom: "12:00", breakTo: "13:00" };
export const WEEKDAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

// Feriados nacionales (art. 184 LOTTT y Ley de Fiestas Nacionales). Los que decreta el Gobierno sobre la marcha no están.
const FIXED_HOLIDAYS = ["01-01", "04-19", "05-01", "06-24", "07-05", "07-24", "10-12", "12-24", "12-25", "12-31"];

/** Domingo de Pascua (calendario gregoriano). */
function easter(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function isHoliday(day: string): boolean {
  if (FIXED_HOLIDAYS.includes(day.slice(5))) return true;
  const sunday = easter(Number(day.slice(0, 4)));
  // Lunes y martes de carnaval, jueves y viernes santos.
  return [-48, -47, -3, -2].some((offset) => addDays(sunday, offset) === day);
}

const STEP_MINUTES = 30;
const SEARCH_DAYS = 30;

export async function getHours(user: User): Promise<Hours> {
  const [row] = await sql<{ hours: Hours | null }>("select hours from clinics where id=$1", [user.clinicId]);
  return row?.hours ?? DEFAULT_HOURS;
}

export function saveHours(user: User, input: Hours) {
  requireDentist(user);
  const days = [...new Set(input.days)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  const isTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (!days.length) throw new UserError("Marque al menos un día de atención.");
  if (!isTime(input.from) || !isTime(input.to) || input.from >= input.to) throw new UserError("El horario de atención no es válido.");
  const rest = input.breakFrom || input.breakTo;
  if (rest && (!isTime(input.breakFrom) || !isTime(input.breakTo) || input.breakFrom >= input.breakTo)) {
    throw new UserError("El descanso no es válido. Deje ambas horas vacías si atiende corrido.");
  }
  const hours: Hours = { days, from: input.from, to: input.to, breakFrom: input.breakFrom, breakTo: input.breakTo };
  return transaction(async (query) => {
    await query("update clinics set hours=$2::jsonb where id=$1", [user.clinicId, JSON.stringify(hours)]);
    await audit(query, user, "horario_guardado", "clinic", user.clinicId);
  });
}

export type FreeSlot = { date: string; time: string; start: Date };

/**
 * Próximos huecos a partir de mañana: como mucho uno antes y otro después del mediodía por día,
 * para que las opciones que se ofrecen sean variadas.
 */
export async function freeSlots(user: User, minutes: number, count = 6, now: Date = new Date()): Promise<FreeSlot[]> {
  const hours = await getHours(user);
  const first = addDays(dateKey(now), 1);
  const busy = (
    await sql<{ starts_at: Date; ends_at: Date }>(
      "select starts_at, ends_at from appointments where clinic_id=$1 and status = any($2) and ends_at > $3 and starts_at < $4",
      [user.clinicId, BUSY, caracasInstant(first, "00:00")!.toISOString(), caracasInstant(addDays(first, SEARCH_DAYS), "00:00")!.toISOString()],
    )
  ).map((a) => [new Date(a.starts_at).getTime(), new Date(a.ends_at).getTime()]);

  const found: FreeSlot[] = [];
  for (let i = 0; i < SEARCH_DAYS && found.length < count; i++) {
    const day = addDays(first, i);
    if (isHoliday(day) || !hours.days.includes(new Date(`${day}T12:00:00Z`).getUTCDay())) continue;
    const open = caracasInstant(day, hours.from)!.getTime();
    const close = caracasInstant(day, hours.to)!.getTime();
    const blocked = [...busy];
    if (hours.breakFrom) blocked.push([caracasInstant(day, hours.breakFrom)!.getTime(), caracasInstant(day, hours.breakTo)!.getTime()]);

    const taken = new Set<boolean>();
    for (let at = open; at + minutes * 60_000 <= close && found.length < count; at += STEP_MINUTES * 60_000) {
      const start = new Date(at);
      const afternoon = timeKey(start) >= "12:00";
      if (taken.has(afternoon) || blocked.some(([from, to]) => at < to && at + minutes * 60_000 > from)) continue;
      taken.add(afternoon);
      found.push({ date: day, time: timeKey(start), start });
    }
  }
  return found;
}
