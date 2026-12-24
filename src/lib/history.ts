import { audit, newId, sha256, User, UserError } from "./core";
import { requireClinico } from "./permisos";
import { Query, sql, transaction } from "./db";
import { datosDe, doctorDe, huellaMedico } from "./doctors";
import { CONDITIONS, isTooth, SURFACES, Surface, ToothRecord } from "./odontogram";
import { nombreDeEntonces } from "./nombres";

export const VISIT_FIELDS = ["reason", "findings", "diagnosis", "treatment", "indications", "next_step"] as const;
export type VisitInput = Record<(typeof VISIT_FIELDS)[number], string>;
export type Visit = VisitInput & { id: string; created_at: Date; author_name: string; prev_hash: string; hash: string; doctor_id: string | null; doctor_name: string | null; doctor_specialty: string | null };
export type Addendum = { id: string; visit_id: string; body: string; created_at: Date; author_name: string };

function visitHash(prev: string, patientId: string, authorId: string, createdAt: Date, data: VisitInput, medico: string[]) {
  return sha256(JSON.stringify([prev, patientId, authorId, createdAt.toISOString(), ...VISIT_FIELDS.map((f) => data[f]), ...medico]));
}

async function assertPatient(query: Query, user: User, patientId: string) {
  const found = await query("select 1 from patients where id=$1 and clinic_id=$2 for update", [patientId, user.clinicId]);
  if (!found.length) throw new UserError("Paciente no encontrado.");
}

export function addVisit(user: User, patientId: string, input: VisitInput, appointmentId: string | null = null, medico?: string) {
  requireClinico(user);
  const data = Object.fromEntries(VISIT_FIELDS.map((f) => [f, (input[f] ?? "").trim().slice(0, 4000)])) as VisitInput;
  if (!data.reason) throw new UserError("Escriba el motivo de la consulta.");
  if (!data.findings && !data.diagnosis && !data.treatment) throw new UserError("Anote hallazgos, diagnóstico o tratamiento.");
  return transaction(async (query) => {
    await assertPatient(query, user, patientId);
    let deLaCita: string | null = null;
    if (appointmentId) {
      const [cita] = await query<{ doctor_id: string | null }>("select doctor_id from appointments where id=$1 and clinic_id=$2 and patient_id=$3", [appointmentId, user.clinicId, patientId]);
      if (!cita) throw new UserError("La cita no corresponde a este paciente.");
      deLaCita = cita.doctor_id;
    }
    const doctorId = user.doctorId ?? (await doctorDe(query, user, medico, deLaCita));
    const firma = await datosDe(query, user, doctorId);
    const last = await query<{ hash: string }>("select hash from visits where clinic_id=$1 and patient_id=$2 order by seq desc limit 1", [user.clinicId, patientId]);
    const prev = last[0]?.hash ?? "";
    const id = newId("evo");
    const createdAt = new Date();
    await query(
      `insert into visits (id, clinic_id, patient_id, appointment_id, author_id, reason, findings, diagnosis, treatment,
         indications, next_step, created_at, prev_hash, hash, doctor_id, doctor_name, doctor_specialty)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [id, user.clinicId, patientId, appointmentId, user.id, ...VISIT_FIELDS.map((f) => data[f]), createdAt.toISOString(), prev,
        visitHash(prev, patientId, user.id, createdAt, data, huellaMedico(doctorId, firma.nombre, firma.especialidad)), doctorId, firma.nombre, firma.especialidad],
    );
    await query("update patients set updated_at=now() where id=$1", [patientId]);
    await audit(query, user, "evolucion_creada", "visit", id);
    return id;
  });
}

export function addAddendum(user: User, visitId: string, body: string) {
  requireClinico(user);
  const text = body.trim().slice(0, 4000);
  if (!text) throw new UserError("Escriba la nota aclaratoria.");
  return transaction(async (query) => {
    const found = await query("select 1 from visits where id=$1 and clinic_id=$2", [visitId, user.clinicId]);
    if (!found.length) throw new UserError("Evolución no encontrada.");
    const id = newId("adn");
    await query("insert into visit_addenda (id, clinic_id, visit_id, author_id, body) values ($1,$2,$3,$4,$5)", [id, user.clinicId, visitId, user.id, text]);
    await audit(query, user, "adenda_creada", "visit", visitId);
  });
}

export async function patientHistory(user: User, patientId: string): Promise<{ visits: Visit[]; addenda: Addendum[]; intact: boolean }> {
  requireClinico(user);
  const rows = await sql<Visit & { author_id: string }>(
    `select v.id, v.reason, v.findings, v.diagnosis, v.treatment, v.indications, v.next_step, v.created_at, v.prev_hash, v.hash,
       v.author_id, ${nombreDeEntonces("u.id", "u.full_name", "v.created_at")} as author_name, v.doctor_id, v.doctor_name, v.doctor_specialty
     from visits v join users u on u.id=v.author_id where v.clinic_id=$1 and v.patient_id=$2 order by v.seq`,
    [user.clinicId, patientId],
  );
  let prev = "";
  let intact = true;
  for (const row of rows) {
    if (row.prev_hash !== prev || row.hash !== visitHash(prev, patientId, row.author_id, new Date(row.created_at), row, huellaMedico(row.doctor_id, row.doctor_name, row.doctor_specialty))) intact = false;
    prev = row.hash;
  }
  const addenda = await sql<Addendum>(
    `select a.id, a.visit_id, a.body, a.created_at, ${nombreDeEntonces("u.id", "u.full_name", "a.created_at")} as author_name from visit_addenda a
     join users u on u.id=a.author_id join visits v on v.id=a.visit_id
     where a.clinic_id=$1 and v.patient_id=$2 order by a.seq`,
    [user.clinicId, patientId],
  );
  return { visits: rows.reverse(), addenda, intact };
}

export function addToothRecord(user: User, patientId: string, tooth: number, surface: Surface | null, condition: string) {
  requireClinico(user);
  const def = CONDITIONS.find((c) => c.key === condition);
  if (!isTooth(tooth) || !def) throw new UserError("Diente o condición no válidos.");
  if (surface ? !def.onSurface || !SURFACES.some((s) => s.key === surface) : !def.onTooth) {
    throw new UserError(`«${def.label}» no se puede marcar ahí.`);
  }
  return transaction(async (query) => {
    await assertPatient(query, user, patientId);
    const id = newId("die");
    await query(
      "insert into tooth_records (id, clinic_id, patient_id, tooth, surface, condition, author_id) values ($1,$2,$3,$4,$5,$6,$7)",
      [id, user.clinicId, patientId, tooth, surface, condition, user.id],
    );
    await audit(query, user, "odontograma", "patient", patientId, `${tooth}${surface ?? ""}: ${condition}`);
  });
}

export async function toothRecords(user: User, patientId: string): Promise<(ToothRecord & { created_at: Date })[]> {
  requireClinico(user);
  return sql<ToothRecord & { created_at: Date }>(
    "select tooth, surface, condition, created_at from tooth_records where clinic_id=$1 and patient_id=$2 order by seq",
    [user.clinicId, patientId],
  );
}
