import { branchFor } from "./branches";
import { audit, newId, User, UserError } from "./core";
import { Query, sql, transaction } from "./db";
import { doctorDe } from "./doctors";
import { insertPatient, PatientInput } from "./patients";
import { linkReferral } from "./referrals";
import { BUSY, RESCHEDULABLE, Status, TRANSITIONS } from "./statuses";
import { addDays, caracasInstant, dateKey, formatTime } from "./time";
import { enqueueCancel } from "./whatsapp/queue";

export type Appointment = {
  id: string;
  patient_id: string;
  patient_name: string;
  phone: string | null;
  provisional: boolean;
  starts_at: Date;
  ends_at: Date;
  reason: string;
  status: Status;
  /** Vacío = el dueño. */
  doctor_id: string | null;
  branch_id: string | null;
  branch_name: string | null;
  branch_address: string | null;
};

const SELECT = `select a.id, a.patient_id, p.full_name as patient_name, coalesce(p.phone, p.guardian_phone) as phone, p.provisional,
  a.starts_at, a.ends_at, a.reason, a.status, a.doctor_id,
  a.branch_id, b.name as branch_name, b.address as branch_address
  from appointments a join patients p on p.id = a.patient_id
  left join clinic_branches b on b.id = a.branch_id and b.clinic_id = a.clinic_id`;

/** doctorId sin definir = el formulario no preguntó. */
export type Slot = {
  date: string; time: string; minutes: number; reason: string; doctorId?: string; branchId?: string;
  /** Día en que ya se confirmó que el paciente tendrá otra cita. */
  otraEseDia?: string;
};

function parseSlot(slot: Slot) {
  const start = caracasInstant(slot.date, slot.time);
  if (!start) throw new UserError("Elija la fecha y la hora de la cita.");
  if (!Number.isInteger(slot.minutes) || slot.minutes < 10 || slot.minutes > 480) throw new UserError("La duración no es válida.");
  return { start, end: new Date(start.getTime() + slot.minutes * 60_000), reason: slot.reason.trim().slice(0, 200) };
}

/** Serializa los cambios de agenda del consultorio para que dos personas no tomen el mismo rato. */
async function lockAgenda(query: Query, user: User) {
  await query("select pg_advisory_xact_lock(hashtext($1))", [user.clinicId]);
}

/** Choca solo con las citas del mismo médico; con un solo médico activo, con todas. */
export async function assertFree(query: Query, user: User, start: Date, end: Date, ignoreId = "", doctorId: string | null = null) {
  const clash = await query<{ patient_name: string; starts_at: Date }>(
    `select p.full_name as patient_name, a.starts_at from appointments a join patients p on p.id=a.patient_id
     where a.clinic_id=$1 and a.id<>$2 and a.status = any($3) and a.starts_at < $4 and a.ends_at > $5
       and (a.doctor_id is not distinct from $6::text or not exists (select 1 from doctors d where d.clinic_id=$1 and d.active))
     order by a.starts_at limit 1`,
    [user.clinicId, ignoreId, BUSY, end.toISOString(), start.toISOString(), doctorId],
  );
  if (clash.length) {
    throw new UserError(`Choca con la cita de ${clash[0].patient_name} a las ${formatTime(new Date(clash[0].starts_at))}`);
  }
}

async function insertAppointment(query: Query, user: User, patientId: string, slot: Slot, rescheduledFrom: string | null, actual: string | null = null, sede?: string | null) {
  const { start, end, reason } = parseSlot(slot);
  const doctorId = await doctorDe(query, user, slot.doctorId, actual);
  await assertFree(query, user, start, end, "", doctorId);
  const branchId = await branchFor(query, user, slot.branchId, sede);
  const id = newId("cita");
  await query(
    `insert into appointments (id, clinic_id, patient_id, starts_at, ends_at, reason, rescheduled_from, created_by, doctor_id, branch_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [id, user.clinicId, patientId, start.toISOString(), end.toISOString(), reason, rescheduledFrom, user.id, doctorId, branchId],
  );
  await audit(query, user, "cita_creada", "appointment", id);
  return id;
}

/** El paciente ya tiene otra cita en pie ese día: no se guarda hasta que lo confirmen. */
export class YaTieneCita extends UserError {
  constructor(aviso: string, public dia: string) { super(aviso); }
}

/** Se mira tras guardar, con la agenda tomada: si hay que preguntar, la transacción se deshace entera. */
async function preguntarSiRepite(query: Query, user: User, nueva: string, slot: Slot): Promise<void> {
  const dia = dateKey(parseSlot(slot).start);
  if (slot.otraEseDia === dia) return;
  const otras = await query<{ full_name: string; starts_at: Date; ends_at: Date; reason: string }>(
    `select p.full_name, o.starts_at, o.ends_at, o.reason from appointments n
     join appointments o on o.clinic_id=n.clinic_id and o.patient_id=n.patient_id and o.id<>n.id
     join patients p on p.id=n.patient_id and p.clinic_id=n.clinic_id
     where n.id=$1 and n.clinic_id=$2 and o.status = any($3) and o.starts_at >= $4 and o.starts_at < $5 order by o.starts_at`,
    [nueva, user.clinicId, BUSY, caracasInstant(dia, "00:00")!.toISOString(), caracasInstant(addDays(dia, 1), "00:00")!.toISOString()],
  );
  if (!otras.length) return;
  const citas = otras.map((o) => `${formatTime(new Date(o.starts_at))} – ${formatTime(new Date(o.ends_at))}${o.reason ? `, ${o.reason}` : ""}`);
  throw new YaTieneCita(`${otras[0].full_name} ya tiene una cita ese día: ${citas.join("; ")}.`, dia);
}

/** Si no viene patientId se crea un paciente provisional con nombre y teléfono. */
export function createAppointment(user: User, who: { patientId?: string; newPatient?: PatientInput; referralId?: string }, slot: Slot) {
  return transaction(async (query) => {
    await lockAgenda(query, user);
    let patientId = who.patientId;
    if (patientId) {
      const found = await query("select 1 from patients where id=$1 and clinic_id=$2", [patientId, user.clinicId]);
      if (!found.length) throw new UserError("Paciente no encontrado.");
    } else {
      patientId = await insertPatient(query, user, who.newPatient ?? {}, true);
    }
    const id = await insertAppointment(query, user, patientId, slot, null);
    await preguntarSiRepite(query, user, id, slot);
    if (who.referralId) await linkReferral(query, user, who.referralId, patientId, id);
    return id;
  });
}

type Row = { patient_id: string; status: Status; starts_at: Date; ends_at: Date; doctor_id: string | null; branch_id: string | null };

async function findOwn(query: Query, user: User, id: string): Promise<Row> {
  const rows = await query<Row>("select patient_id, status, starts_at, ends_at, doctor_id, branch_id from appointments where id=$1 and clinic_id=$2", [id, user.clinicId]);
  if (!rows.length) throw new UserError("Cita no encontrada.");
  return rows[0];
}

/** Efectos de WhatsApp tras un cambio ya confirmado. Nunca rompe el cambio de estado. */
async function notifyWhatsapp(id: string, reschedule: boolean): Promise<void> {
  try {
    await enqueueCancel(id, { reschedule });
  } catch {
    // Ignorado a propósito: la cita ya cambió y no debe revertirse por WhatsApp.
  }
}

export async function changeStatus(user: User, id: string, next: Status, now: Date = new Date()): Promise<void> {
  await transaction(async (query) => {
    await lockAgenda(query, user);
    const current = await findOwn(query, user, id);
    if (!TRANSITIONS[current.status].includes(next)) {
      throw new UserError(`Una cita «${current.status}» no puede pasar a «${next}».`);
    }
    if (next === "No asistió" && new Date(current.starts_at) > now) throw new UserError("La cita todavía no ha comenzado.");
    if (BUSY.includes(next) && !BUSY.includes(current.status)) {
      await assertFree(query, user, new Date(current.starts_at), new Date(current.ends_at), id, current.doctor_id);
    }
    // waitlist_pending: wa-worker ofrece el rato a la lista de espera en su siguiente ciclo, sin frenar al panel.
    await query(
      `update appointments a set status=$2, updated_at=now(),
         waitlist_pending = $3::boolean and a.starts_at > $4::timestamptz and exists (select 1 from wa_sessions w where w.clinic_id=a.clinic_id and w.enabled)
       where a.id=$1`,
      [id, next, next === "Cancelada", now.toISOString()],
    );
    await audit(query, user, "cita_estado", "appointment", id, `${current.status} → ${next}`);
  });
  if (next === "Cancelada") await notifyWhatsapp(id, false);
}

export async function reschedule(user: User, id: string, slot: Slot): Promise<string> {
  const created = await transaction(async (query) => {
    const nueva = await rescheduleIn(query, user, id, slot);
    await preguntarSiRepite(query, user, nueva, slot); // la de antes ya quedó «Reprogramada»: no se cuenta
    return nueva;
  });
  await notifyWhatsapp(id, true);
  return created;
}

/** Reprogramación dentro de una transacción ya abierta. */
export async function rescheduleIn(query: Query, user: User, id: string, slot: Slot): Promise<string> {
  await lockAgenda(query, user);
  const current = await findOwn(query, user, id);
  if (!RESCHEDULABLE.includes(current.status)) throw new UserError(`Una cita «${current.status}» no se puede reprogramar.`);
  const already = await query("select 1 from appointments where rescheduled_from=$1", [id]);
  if (already.length) throw new UserError("Esta cita ya fue reprogramada.");
  // La inasistencia y la cancelación se conservan para las estadísticas.
  if (current.status === "Pendiente" || current.status === "Confirmada") {
    // Si cambia la hora, wa-worker ofrece la anterior a la lista de espera (igual que al cancelar).
    const freed = parseSlot(slot).start.getTime() !== new Date(current.starts_at).getTime();
    await query(
      `update appointments a set status='Reprogramada', updated_at=now(),
         waitlist_pending = $2::boolean and a.starts_at > now() and exists (select 1 from wa_sessions w where w.clinic_id=a.clinic_id and w.enabled)
       where a.id=$1`,
      [id, freed],
    );
  }
  const nueva = await insertAppointment(query, user, current.patient_id, slot, id, current.doctor_id, current.branch_id);
  await query("update referrals set appointment_id=$2 where appointment_id=$1", [id, nueva]);
  return nueva;
}

type Rato = { id: string; patient_id: string; starts_at: Date; ends_at: Date; status: Status };

/** Citas en pie del mismo paciente que se cruzan: con médicos distintos se permite, pero se avisa. */
export function cruces<T extends Rato>(citas: T[]): Map<string, T> {
  const vivas = citas.filter((a) => BUSY.includes(a.status));
  return new Map(vivas.flatMap((a) => {
    const otra = vivas.find((b) => b.id !== a.id && b.patient_id === a.patient_id && b.starts_at < a.ends_at && b.ends_at > a.starts_at);
    return otra ? [[a.id, otra] as const] : [];
  }));
}

export async function appointmentsOn(user: User, day: string, branchId?: string): Promise<Appointment[]> {
  const from = caracasInstant(day, "00:00");
  const to = caracasInstant(addDays(day, 1), "00:00");
  if (!from || !to) return [];
  return sql<Appointment>(`${SELECT} where a.clinic_id=$1 and a.starts_at >= $2 and a.starts_at < $3 and ($4::text is null or a.branch_id=$4) order by a.starts_at`, [
    user.clinicId, from.toISOString(), to.toISOString(), branchId ?? null,
  ]);
}

/** De los `days` días desde `from`, cuáles tienen alguna cita en pie. */
export async function busyDays(user: User, from: string, days: number): Promise<Set<string>> {
  const rows = await sql<{ starts_at: Date }>(
    "select starts_at from appointments where clinic_id=$1 and status = any($2) and starts_at >= $3 and starts_at < $4",
    [user.clinicId, BUSY, caracasInstant(from, "00:00")!.toISOString(), caracasInstant(addDays(from, days), "00:00")!.toISOString()],
  );
  return new Set(rows.map((r) => dateKey(new Date(r.starts_at))));
}

export async function appointmentById(user: User, id: string): Promise<Appointment | null> {
  const rows = await sql<Appointment>(`${SELECT} where a.clinic_id=$1 and a.id=$2`, [user.clinicId, id]);
  return rows[0] ?? null;
}

export async function patientAppointments(user: User, patientId: string): Promise<Appointment[]> {
  return sql<Appointment>(`${SELECT} where a.clinic_id=$1 and a.patient_id=$2 order by a.starts_at desc limit 20`, [user.clinicId, patientId]);
}
