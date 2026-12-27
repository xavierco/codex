import { audit, User, UserError } from "./core";
import { requireAdmin } from "./permisos";
import { sql, transaction } from "./db";
import { BUSY } from "./statuses";
import { addDays, caracasInstant, dateKey, isDateKey, timeKey } from "./time";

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

/** Igual que al guardar (assertFree): las citas del mismo médico, o todas si hay uno solo. $5 = médico. */
const DEL_MEDICO = "(a.doctor_id is not distinct from $5::text or not exists (select 1 from doctors d where d.clinic_id=$1 and d.active))";

const STEP_MINUTES = 30;
const SEARCH_DAYS = 30;

export async function getHours(user: Pick<User, "clinicId">): Promise<Hours> {
  const [row] = await sql<{ hours: Hours | null }>("select hours from clinics where id=$1", [user.clinicId]);
  return row?.hours ?? DEFAULT_HOURS;
}

export function saveHours(user: User, input: Hours) {
  requireAdmin(user);
  const days = [...new Set(input.days)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  const isTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (!days.length) throw new UserError("Marque al menos un día de atención.");
  if (!isTime(input.from) || !isTime(input.to) || input.from >= input.to) throw new UserError("El horario de atención no es válido.");
  const rest = input.breakFrom || input.breakTo;
  if (rest && (!isTime(input.breakFrom) || !isTime(input.breakTo) || input.breakFrom >= input.breakTo)) {
    throw new UserError("El descanso no es válido. Deje ambas horas vacías si atiende corrido.");
  }
  if (rest && (input.breakFrom < input.from || input.breakTo > input.to)) {
    throw new UserError("El descanso debe quedar dentro del horario de atención.");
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
export async function freeSlots(user: Pick<User, "clinicId">, minutes: number, count = 6, now: Date = new Date(), doctorId: string | null = null): Promise<FreeSlot[]> {
  const hours = await getHours(user);
  const first = addDays(dateKey(now), 1);
  const busy = (
    await sql<{ starts_at: Date; ends_at: Date }>(
      `select starts_at, ends_at from appointments a where clinic_id=$1 and status = any($2) and ends_at > $3 and starts_at < $4 and ${DEL_MEDICO}`,
      [user.clinicId, BUSY, caracasInstant(first, "00:00")!.toISOString(), caracasInstant(addDays(first, SEARCH_DAYS), "00:00")!.toISOString(), doctorId],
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

export type DaySchedule = {
  date: string;
  closed: boolean;
  reason?: string;
  open?: string;
  close?: string;
  busy: { start: string; end: string; patient: string }[];
  free: string[];
};

const LOOKUP_STEP_MINUTES = 15;

/** Disponibilidad de un día concreto: horas ocupadas (sin nombres completos) y horas de inicio libres. */
export async function daySchedule(user: Pick<User, "clinicId">, date: string, minutes: number, now: Date = new Date(), exceptId?: string, doctorId: string | null = null): Promise<DaySchedule> {
  if (!isDateKey(date)) throw new UserError("La fecha no es válida.");
  if (!Number.isInteger(minutes) || minutes < 10 || minutes > 480) throw new UserError("La duración no es válida.");
  const hours = await getHours(user);
  const rows = (
    await sql<{ id: string; starts_at: Date; ends_at: Date; full_name: string }>(
      `select a.id, a.starts_at, a.ends_at, p.full_name from appointments a join patients p on p.id = a.patient_id
     where a.clinic_id=$1 and a.status = any($2) and a.starts_at >= $3 and a.starts_at < $4 and ${DEL_MEDICO} order by a.starts_at`,
      [user.clinicId, BUSY, caracasInstant(date, "00:00")!.toISOString(), caracasInstant(addDays(date, 1), "00:00")!.toISOString(), doctorId],
    )
  ).filter((r) => r.id !== exceptId);
  const busyRanges = rows.map((r) => [new Date(r.starts_at).getTime(), new Date(r.ends_at).getTime()] as const);
  const busy = rows.map((r) => ({
    start: timeKey(new Date(r.starts_at)),
    end: timeKey(new Date(r.ends_at)),
    patient: r.full_name.trim().split(/\s+/)[0] ?? "",
  }));

  if (isHoliday(date)) return { date, closed: true, reason: "Feriado", busy, free: [] };
  if (!hours.days.includes(new Date(`${date}T12:00:00Z`).getUTCDay())) {
    return { date, closed: true, reason: "Cerrado ese día", busy, free: [] };
  }

  const open = caracasInstant(date, hours.from)!.getTime();
  const close = caracasInstant(date, hours.to)!.getTime();
  const blocked: (readonly [number, number])[] = [...busyRanges];
  if (hours.breakFrom) blocked.push([caracasInstant(date, hours.breakFrom)!.getTime(), caracasInstant(date, hours.breakTo)!.getTime()]);

  const duration = minutes * 60_000;
  const isToday = date === dateKey(now);
  const free: string[] = [];
  for (let at = open; at + duration <= close; at += LOOKUP_STEP_MINUTES * 60_000) {
    if (isToday && at < now.getTime()) continue;
    if (blocked.some(([from, to]) => at < to && at + duration > from)) continue;
    free.push(timeKey(new Date(at)));
  }
  return { date, closed: false, open: hours.from, close: hours.to, busy, free };
}
