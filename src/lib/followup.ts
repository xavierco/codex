import { audit, newId, User, UserError } from "./core";
import { sql, transaction } from "./db";
import { addMonths } from "./paperwork";
import { normalizePhone } from "./patients";
import { caracasInstant, dateKey } from "./time";

/** Tras invitar a alguien, no se vuelve a proponer en este plazo. */
export const QUIET_DAYS = 90;
export const MONTH_OPTIONS = [6, 12, 24];
const PAGE = 50;

export type Dormant = {
  id: string;
  full_name: string;
  phone: string | null;
  guardian_name: string | null;
  guardian_phone: string | null;
  whatsapp_opt_in: boolean | null;
  last_seen: Date;
  contacted_at: Date | null;
};

/**
 * Pacientes atendidos por última vez hace al menos `months` meses y sin cita pendiente.
 * Quien pidió no recibir mensajes no aparece.
 */
export async function dormantPatients(user: User, months: number, now: Date = new Date()) {
  const limit = caracasInstant(addMonths(dateKey(now), -months), "23:59")!;
  const rows = await sql<Dormant>(
    `with seen as (
       select patient_id, max(at) as last_seen from (
         select patient_id, starts_at as at from appointments where clinic_id=$1 and status='Atendida'
         union all select patient_id, created_at as at from visits where clinic_id=$1
       ) x group by patient_id
     )
     select p.id, p.full_name, p.phone, p.guardian_name, p.guardian_phone, p.whatsapp_opt_in, s.last_seen,
       (select max(f.sent_at) from follow_ups f where f.patient_id=p.id) as contacted_at
     from seen s join patients p on p.id = s.patient_id
     where p.clinic_id=$1 and s.last_seen <= $2 and p.whatsapp_opt_in is distinct from false
       and coalesce(p.phone, p.guardian_phone) is not null
       and not exists (select 1 from appointments a where a.patient_id=p.id and a.starts_at > $3
         and a.status in ('Pendiente','Confirmada','En camino','En sala'))
     order by s.last_seen desc`,
    [user.clinicId, limit.toISOString(), now.toISOString()],
  );
  const all = rows.map((r) => ({ ...r, last_seen: new Date(r.last_seen), contacted_at: r.contacted_at ? new Date(r.contacted_at) : null }));
  const recent = (r: Dormant) => !!r.contacted_at && now.getTime() - r.contacted_at.getTime() < QUIET_DAYS * 86_400_000;
  const pending = all.filter((r) => !recent(r));
  return { pending: pending.slice(0, PAGE), total: pending.length, contacted: all.filter(recent) };
}

export function markFollowUp(user: User, patientId: string) {
  return transaction(async (query) => {
    const [row] = await query<{ whatsapp_opt_in: boolean | null }>("select whatsapp_opt_in from patients where id=$1 and clinic_id=$2", [
      patientId, user.clinicId,
    ]);
    if (!row) throw new UserError("Paciente no encontrado.");
    if (!row.whatsapp_opt_in) throw new UserError("El paciente no ha aceptado mensajes por WhatsApp.");
    await query("insert into follow_ups (id, clinic_id, patient_id, sent_by) values ($1,$2,$3,$4)", [newId("seg"), user.clinicId, patientId, user.id]);
    await audit(query, user, "invitacion_control", "patient", patientId);
  });
}

/** El paciente pidió que no le escriban. Para volver a hacerlo hay que marcar la casilla de su ficha. */
export function stopMessages(user: User, patientId: string) {
  return transaction(async (query) => {
    const rows = await query("update patients set whatsapp_opt_in=false, updated_at=now() where id=$1 and clinic_id=$2 returning id", [
      patientId, user.clinicId,
    ]);
    if (!rows.length) throw new UserError("Paciente no encontrado.");
    await audit(query, user, "whatsapp_rechazado", "patient", patientId);
  });
}

export type MissedCall = {
  id: string;
  phone: string;
  name: string;
  patient_id: string | null;
  patient_name: string | null;
  whatsapp_opt_in: boolean | null;
  note: string;
  created_at: Date;
};

const CALLS = `select c.id, c.phone, c.name, c.patient_id, p.full_name as patient_name, p.whatsapp_opt_in, c.note, c.created_at
  from missed_calls c left join patients p on p.id = c.patient_id`;

export async function openCalls(user: User): Promise<MissedCall[]> {
  const rows = await sql<MissedCall>(`${CALLS} where c.clinic_id=$1 and c.resolved_at is null order by c.created_at`, [user.clinicId]);
  return rows.map((r) => ({ ...r, created_at: new Date(r.created_at) }));
}

export async function getCall(user: User, id: string): Promise<MissedCall | null> {
  const rows = await sql<MissedCall>(`${CALLS} where c.clinic_id=$1 and c.id=$2`, [user.clinicId, id]);
  return rows[0] ?? null;
}

export function addMissedCall(user: User, input: { phone: string; name: string; note: string }) {
  const phone = normalizePhone(input.phone);
  if (!phone) throw new UserError("El teléfono no es válido. Ejemplo: 0414-1234567.");
  return transaction(async (query) => {
    const open = await query("select 1 from missed_calls where clinic_id=$1 and phone=$2 and resolved_at is null", [user.clinicId, phone]);
    if (open.length) throw new UserError("Ese número ya está en la lista por devolver.");
    // Solo se enlaza si el número es de una sola persona: en una familia puede ser de varias.
    const matches = await query<{ id: string }>("select id from patients where clinic_id=$1 and (phone=$2 or guardian_phone=$2) limit 2", [
      user.clinicId, phone,
    ]);
    const id = newId("lla");
    await query("insert into missed_calls (id, clinic_id, phone, name, patient_id, note, created_by) values ($1,$2,$3,$4,$5,$6,$7)", [
      id, user.clinicId, phone, input.name.trim().slice(0, 120), matches.length === 1 ? matches[0].id : null, input.note.trim().slice(0, 300), user.id,
    ]);
    await audit(query, user, "llamada_anotada", "missed_call", id);
    return id;
  });
}

export function resolveCall(user: User, id: string) {
  return transaction(async (query) => {
    const rows = await query(
      "update missed_calls set resolved_at=now(), resolved_by=$3 where id=$1 and clinic_id=$2 and resolved_at is null returning id",
      [id, user.clinicId, user.id],
    );
    if (!rows.length) throw new UserError("Esa llamada ya estaba resuelta.");
    await audit(query, user, "llamada_resuelta", "missed_call", id);
  });
}
