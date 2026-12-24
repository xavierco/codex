// Datos ficticios para `npm run demo` (base en data/demo). Las credenciales solo existen ahí.
import { insertUser } from "./accounts";
import { newId } from "./core";
import { MISSED_CALLS } from "./features";
import { anotarNombre } from "./nombres";
import type { Query } from "./db";
import { dateKey } from "./time";

export const DEMO_LOGIN = { username: "demo", password: "demo-odonto-2026" };
export const DEMO_DUENO = "Dr. Andrés Dueño (ficticio)";
const DUENO_ANTERIOR = "Odontólogo de Prueba";
export const DEMO_ASSISTANT = { username: "asistente", password: "asistente-demo-2026" };
export const DEMO_BACKUP_PASSWORD = "respaldo-demo-2026";
export const DEMO_MEDICOS = [
  { access: "admin", username: "admin.demo", password: "admin-demo-2026", fullName: "Dra. Carla Admin (ficticia)", specialty: "Ortodoncia" },
  { access: "asistencial", username: "clinico.demo", password: "clinico-demo-2026", fullName: "Dr. Luis Asistencial (ficticio)", specialty: "Endodoncia" },
] as const;

type Transaccion = <R>(fn: (q: Query) => Promise<R>) => Promise<R>;

export async function seedDemo(query: Query, transaction: Transaccion) {
  await sembrar(query, transaction);
  await medicosDeDemo(query, transaction);
  await renombrarDueno(query, transaction);
}

/** En una demo ya sembrada, solo si el dueño conserva el nombre de ejemplo de antes. */
async function renombrarDueno(query: Query, transaction: Transaccion) {
  const [d] = await query<{ id: string; clinic_id: string; specialty: string }>(
    "select id, clinic_id, specialty from users where username=$1 and role='odontologo' and full_name=$2",
    [DEMO_LOGIN.username, DUENO_ANTERIOR],
  );
  if (!d) return;
  await transaction(async (q) => {
    await anotarNombre(q, d.clinic_id, d.id, DUENO_ANTERIOR, d.specialty);
    await q("update users set full_name=$2 where id=$1", [d.id, DEMO_DUENO]);
  });
}

async function medicosDeDemo(query: Query, transaction: Transaccion) {
  const [dueno] = await query<{ clinic_id: string }>("select clinic_id from users where username=$1 and role='odontologo'", [DEMO_LOGIN.username]);
  if (!dueno || (await query("select 1 from users where username = any($1)", [DEMO_MEDICOS.map((m) => m.username)])).length) return;
  await transaction(async (q) => {
    for (const m of DEMO_MEDICOS) {
      const userId = await insertUser(q, dueno.clinic_id, m.access, m);
      await q("insert into doctors (id, clinic_id, full_name, specialty, access, user_id) values ($1,$2,$3,$4,$5,$6)", [newId("med"), dueno.clinic_id, m.fullName, m.specialty, m.access, userId]);
    }
    // Una cita de hoy para cada uno, si las de la siembra siguen sin médico.
    for (const [i, m] of DEMO_MEDICOS.entries()) {
      await q(
        `update appointments set doctor_id=(select d.id from doctors d join users u on u.id=d.user_id where u.username=$2)
         where id = (select id from appointments where clinic_id=$1 and doctor_id is null order by starts_at desc offset $3 limit 1)`,
        [dueno.clinic_id, m.username, i],
      );
    }
  });
}

async function sembrar(query: Query, transaction: Transaccion) {
  if ((await query("select 1 from users limit 1")).length) return;
  await transaction(async (q) => {
    const clinicId = newId("cli");
    await q("insert into clinics (id, name, rif) values ($1,$2,$3)", [clinicId, "Consultorio de Prueba", "J-00000000-0"]);
    const dentist = await insertUser(q, clinicId, "odontologo", { fullName: DEMO_DUENO, ...DEMO_LOGIN });
    await insertUser(q, clinicId, "asistente", { fullName: "Asistente de Prueba", ...DEMO_ASSISTANT });

    const people = [
      { name: "María Pérez (ficticia)", id: "12345678", birth: "1988-05-12", phone: "+584140000001", antecedents: ["hipertension", "alergia_penicilina"], time: "09:00", status: "Confirmada", reason: "Control y limpieza" },
      { name: "José Rodríguez (ficticio)", id: "23456789", birth: "1975-11-03", phone: "+584120000002", antecedents: ["diabetes"], time: "10:00", status: "Pendiente", reason: "Dolor en molar" },
      { name: "Ana Gómez (ficticia)", id: "34567890", birth: "2015-02-20", phone: "+584160000003", antecedents: [], time: "11:30", status: "Pendiente", reason: "Valoración" },
    ];
    for (const person of people) {
      const patientId = newId("pac");
      await q(
        `insert into patients (id, clinic_id, full_name, id_type, id_number, birth_date, phone, antecedents, created_by)
         values ($1,$2,$3,'V',$4,$5,$6,$7,$8)`,
        [patientId, clinicId, person.name, person.id, person.birth, person.phone, person.antecedents, dentist],
      );
      const start = new Date(`${dateKey()}T${person.time}:00-04:00`);
      await q(
        `insert into appointments (id, clinic_id, patient_id, starts_at, ends_at, reason, status, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [newId("cita"), clinicId, patientId, start.toISOString(), new Date(start.getTime() + 45 * 60_000).toISOString(), person.reason, person.status, dentist],
      );
    }

    // Para ver «Seguimiento»: alguien atendido hace ocho meses.
    const oldId = newId("pac");
    await q(
      `insert into patients (id, clinic_id, full_name, id_type, id_number, phone, whatsapp_opt_in, created_by)
       values ($1,$2,'Pedro Salazar (ficticio)','V','45678901','+584240000004',true,$3)`,
      [oldId, clinicId, dentist],
    );
    const past = new Date(Date.now() - 240 * 86_400_000);
    await q(
      `insert into appointments (id, clinic_id, patient_id, starts_at, ends_at, reason, status, created_by)
       values ($1,$2,$3,$4,$5,'Control','Atendida',$6)`,
      [newId("cita"), clinicId, oldId, past.toISOString(), new Date(past.getTime() + 45 * 60_000).toISOString(), dentist],
    );
    if (MISSED_CALLS) {
      await q("insert into missed_calls (id, clinic_id, phone, name, note, created_by) values ($1,$2,'+584260000005','Carla (ficticia)','Llamó al mediodía',$3)", [
        newId("lla"), clinicId, dentist,
      ]);
    }
  });
}
