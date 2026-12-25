/** Remisiones internas: de quién, a quién y por qué. El estado sale de la cita que se agende desde ellas. */
import { audit, newId, User, UserError } from "./core";
import { requireClinico } from "./permisos";
import { Query, sql, transaction } from "./db";
import { datosDe, doctorDe } from "./doctors";

export type Referral = {
  id: string; patient_id: string; patient_name: string; from_doctor_id: string | null; to_doctor_id: string | null;
  from_name: string | null; from_specialty: string | null; to_name: string | null; to_specialty: string | null;
  reason: string; created_at: Date; starts_at: Date | null; status: "pendiente" | "agendada" | "atendida" | "anulada";
};

const SELECT = `select r.id, r.patient_id, p.full_name as patient_name, r.from_doctor_id, r.to_doctor_id, r.from_name, r.from_specialty, r.to_name, r.to_specialty, r.reason, r.created_at, a.starts_at,
  case when r.cancelled_at is not null then 'anulada' when a.status='Atendida' then 'atendida'
    when a.status in ('Pendiente','Confirmada','En camino','En sala') then 'agendada' else 'pendiente' end as status
  from referrals r join patients p on p.id=r.patient_id left join appointments a on a.id=r.appointment_id`;

export function referrals(user: User, patientId: string | null = null): Promise<Referral[]> {
  return sql<Referral>(`${SELECT} where r.clinic_id=$1 and ($2::text is null or r.patient_id=$2) order by r.created_at desc limit 200`, [user.clinicId, patientId]);
}

export async function referralById(user: User, id: string, query: Query = sql): Promise<Referral | null> {
  const [r] = await query<Referral>(`${SELECT} where r.clinic_id=$1 and r.id=$2`, [user.clinicId, id]);
  return r ?? null;
}

export function createReferral(user: User, patientId: string, input: { from: string; to: string; reason: string }) {
  requireClinico(user);
  const reason = input.reason.trim().slice(0, 300);
  if (!reason) throw new UserError("Escriba el motivo de la remisión.");
  if (input.from === input.to) throw new UserError("Elija a otro médico.");
  return transaction(async (query) => {
    if (!(await query("select 1 from patients where id=$1 and clinic_id=$2", [patientId, user.clinicId])).length) {
      throw new UserError("Paciente no encontrado.");
    }
    const id = newId("rem");
    const from = user.doctorId ?? (await doctorDe(query, user, input.from));
    const to = await doctorDe(query, user, input.to);
    const [de, a] = [await datosDe(query, user, from), await datosDe(query, user, to)];
    await query(
      `insert into referrals (id, clinic_id, patient_id, from_doctor_id, to_doctor_id, reason, created_by, from_name, from_specialty, to_name, to_specialty)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [id, user.clinicId, patientId, from, to, reason, user.id, de.nombre, de.especialidad, a.nombre, a.especialidad],
    );
    await audit(query, user, "remision_creada", "referral", id);
    return id;
  });
}

/** Solo una pendiente; no se borra, queda anulada. */
export function cancelReferral(user: User, id: string) {
  requireClinico(user);
  return transaction(async (query) => {
    if ((await referralById(user, id, query))?.status !== "pendiente") throw new UserError("Solo se anula una remisión pendiente.");
    await query("update referrals set cancelled_at=now() where id=$1", [id]);
    await audit(query, user, "remision_anulada", "referral", id);
  });
}

/** Al agendar desde la remisión, dentro de la transacción de la cita. */
export async function linkReferral(query: Query, user: User, id: string, patientId: string, appointmentId: string) {
  const r = await referralById(user, id, query);
  if (!r || r.patient_id !== patientId || r.status !== "pendiente") throw new UserError("Esa remisión ya no está pendiente.");
  await query("update referrals set appointment_id=$2 where id=$1", [id, appointmentId]);
  await audit(query, user, "remision_agendada", "referral", id);
}
