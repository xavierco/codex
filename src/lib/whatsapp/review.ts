import { type User, UserError } from "../core";
import { sql } from "../db";

/** Ventana de revisión: las respuestas más antiguas dejan de mostrarse aunque no se hayan marcado. */
export const REVIEW_DAYS = 3;
const DAY_MS = 86_400_000;

export type ReviewItem = {
  id: string;
  received_at: Date;
  action: string;
  appointment_id: string | null;
  starts_at: Date | null;
  patient_name: string | null;
  phone: string | null;
};

/**
 * Respuestas de WhatsApp que necesitan una persona, de la clínica del usuario.
 * Solo datos de la cita y del paciente: nunca se muestra texto libre de los mensajes (no se guarda).
 * clinic_id se rellena desde la cita o desde la conversación de agendamiento (que puede no tener cita todavía).
 */
export async function reviewList(user: User, now: Date = new Date()): Promise<ReviewItem[]> {
  const rows = await sql<Omit<ReviewItem, "received_at" | "starts_at"> & { received_at: Date; starts_at: Date | null }>(
    `select i.id, i.received_at, i.action, i.appointment_id, a.starts_at, p.full_name as patient_name,
       coalesce(p.phone, p.guardian_phone, case when i.intent in ('booking','ai') then '+' || i.from_phone end) as phone
     from wa_inbound i
       left join appointments a on a.id = i.appointment_id
       left join patients p on p.id = a.patient_id
     where i.clinic_id = $1 and i.needs_review and i.reviewed_at is null and i.received_at >= $2
     order by i.received_at desc`,
    [user.clinicId, new Date(now.getTime() - REVIEW_DAYS * DAY_MS).toISOString()],
  );
  return rows.map((r) => ({
    ...r,
    received_at: new Date(r.received_at),
    starts_at: r.starts_at ? new Date(r.starts_at) : null,
  }));
}

/** Marca una respuesta como revisada. Solo si pertenece a la clínica del usuario. */
export async function markReviewed(user: User, id: string): Promise<void> {
  const rows = await sql<{ id: string }>(
    "update wa_inbound set reviewed_at = now() where id = $1 and clinic_id = $2 and needs_review and reviewed_at is null returning id",
    [id, user.clinicId],
  );
  if (!rows.length) throw new UserError("Respuesta no encontrada.");
}
