import { audit, newId, User, UserError } from "./core";
import { sql, transaction } from "./db";
import { maskDocument } from "./mask";
import { MessageData, ReminderKind } from "./messages";
import type { Status } from "./statuses";
import { addDays, caracasInstant, dateKey } from "./time";

const HOUR = 3_600_000;
/** Minutos de gracia antes de preguntar si el paciente llegó. */
const LATE_MINUTES = 20;
/** Días que una ausencia o cancelación sin nueva cita sigue a la vista. */
const MISSED_DAYS = 7;

export type Visit = {
  doctor_id: string | null;
  id: string;
  patient_id: string;
  patient_name: string;
  /** Documento ya enmascarado: el número completo no sale del servidor. */
  patient_doc?: string;
  phone: string | null;
  guardian_name: string | null;
  guardian_phone: string | null;
  whatsapp_opt_in: boolean | null;
  starts_at: Date;
  ends_at: Date;
  created_at: Date;
  status: Status;
  reason: string;
  branch_name?: string | null;
  branch_address?: string | null;
  /** Última vez que se envió cada tipo de mensaje. */
  sent: Partial<Record<ReminderKind, Date>>;
};

const SELECT = `select a.id, a.patient_id, p.full_name as patient_name, p.id_type, p.id_number, p.phone, p.guardian_name, p.guardian_phone, p.whatsapp_opt_in,
  a.starts_at, a.ends_at, a.created_at, a.status, a.reason, a.doctor_id,
  b.name as branch_name, b.address as branch_address from appointments a join patients p on p.id = a.patient_id
  left join clinic_branches b on b.id = a.branch_id and b.clinic_id = a.clinic_id`;

async function visitsWhere(user: User, where: string, params: unknown[]): Promise<Visit[]> {
  const rows = await sql<Omit<Visit, "sent" | "patient_doc"> & { id_type: string | null; id_number: string | null }>(`${SELECT} where a.clinic_id=$1 and ${where} order by a.starts_at`, [user.clinicId, ...params]);
  const sent = await sql<{ appointment_id: string; kind: ReminderKind; at: Date }>(
    "select appointment_id, kind, max(sent_at) as at from reminders where clinic_id=$1 and appointment_id = any($2) group by appointment_id, kind",
    [user.clinicId, rows.map((r) => r.id)],
  );
  return rows.map(({ id_type, id_number, ...row }) => ({
    ...row,
    patient_doc: maskDocument(id_number, id_type),
    starts_at: new Date(row.starts_at),
    ends_at: new Date(row.ends_at),
    created_at: new Date(row.created_at),
    sent: Object.fromEntries(sent.filter((s) => s.appointment_id === row.id).map((s) => [s.kind, new Date(s.at)])),
  }));
}

export async function visitById(user: User, id: string): Promise<Visit | null> {
  return (await visitsWhere(user, "a.id = $2", [id]))[0] ?? null;
}

const waiting = (v: Visit) => v.status === "Pendiente" || v.status === "Confirmada";

/**
 * Recordatorio que toca enviar ahora. El de 24 h se omite si la cita se creó con menos de un día,
 * y caduca cuando faltan menos de 3 horas.
 */
export function reminderDue(visit: Visit, now: Date = new Date()): "24h" | "2h" | null {
  const left = visit.starts_at.getTime() - now.getTime();
  if (!waiting(visit) || left <= 0) return null;
  if (left <= 2 * HOUR) return visit.sent["2h"] ? null : "2h";
  const bookedEarly = visit.starts_at.getTime() - visit.created_at.getTime() >= 24 * HOUR;
  return left <= 24 * HOUR && left > 3 * HOUR && bookedEarly && !visit.sent["24h"] ? "24h" : null;
}

/** Con quién hablar: el paciente, o el representante si el paciente no tiene teléfono. */
export function contactOf(visit: Visit): { phone: string | null; to: string; about: string } {
  if (visit.phone || !visit.guardian_phone) return { phone: visit.phone, to: visit.patient_name, about: "" };
  return { phone: visit.guardian_phone, to: visit.guardian_name ?? "", about: visit.patient_name };
}

export async function messageData(user: User, visit: Visit): Promise<MessageData> {
  const [clinic] = await sql<{ name: string; address: string }>("select name, coalesce(address,'') as address from clinics where id=$1", [user.clinicId]);
  const { to, about } = contactOf(visit);
  return { clinic: clinic.name, address: clinic.address, to, about, doc: visit.patient_doc, startsAt: visit.starts_at, confirmed: visit.status === "Confirmada",
    ...(visit.branch_name ? { branch: { name: visit.branch_name, address: visit.branch_address ?? "" } } : {}) };
}

export async function dueReminders(user: User, now: Date = new Date()): Promise<{ visit: Visit; kind: "24h" | "2h" }[]> {
  const visits = await visitsWhere(user, "a.status in ('Pendiente','Confirmada') and a.starts_at > $2 and a.starts_at <= $3", [
    now.toISOString(), new Date(now.getTime() + 24 * HOUR).toISOString(),
  ]);
  return visits.flatMap((visit) => {
    const kind = reminderDue(visit, now);
    return kind ? [{ visit, kind }] : [];
  });
}

/** El día que muestra «Tu mañana»: el próximo con citas (el viernes salta al lunes). */
export async function nextBusyDay(user: User, now: Date = new Date()): Promise<string> {
  const tomorrow = addDays(dateKey(now), 1);
  const [row] = await sql<{ starts_at: Date }>(
    `select starts_at from appointments where clinic_id=$1 and status in ('Pendiente','Confirmada','En camino') and starts_at >= $2 and starts_at < $3
     order by starts_at limit 1`,
    [user.clinicId, caracasInstant(tomorrow, "00:00")!.toISOString(), caracasInstant(addDays(tomorrow, 14), "00:00")!.toISOString()],
  );
  return row ? dateKey(new Date(row.starts_at)) : tomorrow;
}

export async function dayVisits(user: User, day: string): Promise<Visit[]> {
  return visitsWhere(user, "a.status in ('Pendiente','Confirmada','En camino','En sala','Atendida') and a.starts_at >= $2 and a.starts_at < $3", [
    caracasInstant(day, "00:00")!.toISOString(), caracasInstant(addDays(day, 1), "00:00")!.toISOString(),
  ]);
}

/** Citas de hoy que ya debían haber empezado y nadie marcó. */
export async function lateVisits(user: User, now: Date = new Date()): Promise<Visit[]> {
  return visitsWhere(user, "a.status in ('Pendiente','Confirmada','En camino') and a.starts_at >= $2 and a.starts_at <= $3", [
    caracasInstant(dateKey(now), "00:00")!.toISOString(), new Date(now.getTime() - LATE_MINUTES * 60_000).toISOString(),
  ]);
}

/** Ausencias y cancelaciones recientes de pacientes que no tienen otra cita. */
export async function missedVisits(user: User, now: Date = new Date()): Promise<Visit[]> {
  const rows = await visitsWhere(
    user,
    `a.status in ('No asistió','Cancelada') and a.starts_at >= $2 and a.starts_at < $3
     and not exists (select 1 from appointments n where n.rescheduled_from = a.id)
     and not exists (select 1 from appointments f where f.patient_id = a.patient_id and f.starts_at > $4
       and f.status in ('Pendiente','Confirmada','En camino','En sala','Atendida'))`,
    [
      new Date(now.getTime() - MISSED_DAYS * 24 * HOUR).toISOString(),
      new Date(now.getTime() + MISSED_DAYS * 24 * HOUR).toISOString(),
      now.toISOString(),
    ],
  );
  // Una sola tarjeta por paciente: la más reciente.
  return [...new Map(rows.map((r) => [r.patient_id, r])).values()];
}

/** Anota que se abrió WhatsApp con el mensaje. Solo con permiso del paciente. */
export function markSent(user: User, appointmentId: string, kind: ReminderKind) {
  if (!["24h", "2h", "reprogramar", "nueva_fecha"].includes(kind)) throw new UserError("Tipo de mensaje no válido.");
  return transaction(async (query) => {
    const [row] = await query<{ whatsapp_opt_in: boolean | null }>(
      "select p.whatsapp_opt_in from appointments a join patients p on p.id=a.patient_id where a.id=$1 and a.clinic_id=$2",
      [appointmentId, user.clinicId],
    );
    if (!row) throw new UserError("Cita no encontrada.");
    if (!row.whatsapp_opt_in) throw new UserError("El paciente no ha aceptado mensajes por WhatsApp.");
    await query("insert into reminders (id, clinic_id, appointment_id, kind, sent_by) values ($1,$2,$3,$4,$5)", [
      newId("rec"), user.clinicId, appointmentId, kind, user.id,
    ]);
    await audit(query, user, "mensaje_abierto", "appointment", appointmentId, kind);
  });
}

export function allowWhatsapp(user: User, patientId: string) {
  return transaction(async (query) => {
    const rows = await query("update patients set whatsapp_opt_in=true, updated_at=now() where id=$1 and clinic_id=$2 returning id", [
      patientId, user.clinicId,
    ]);
    if (!rows.length) throw new UserError("Paciente no encontrado.");
    await audit(query, user, "whatsapp_aceptado", "patient", patientId);
  });
}
