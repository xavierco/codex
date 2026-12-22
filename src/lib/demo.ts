// Datos ficticios para `npm run demo` (base en data/demo). Las credenciales solo existen ahí.
import { insertUser } from "./accounts";
import { newId } from "./core";
import { MISSED_CALLS } from "./features";
import type { Query } from "./db";
import { dateKey } from "./time";

export const DEMO_LOGIN = { username: "demo", password: "demo-odonto-2026" };
export const DEMO_ASSISTANT = { username: "asistente", password: "asistente-demo-2026" };
export const DEMO_BACKUP_PASSWORD = "respaldo-demo-2026";

export async function seedDemo(query: Query, transaction: <R>(fn: (q: Query) => Promise<R>) => Promise<R>) {
  if ((await query("select 1 from users limit 1")).length) return;
  await transaction(async (q) => {
    const clinicId = newId("cli");
    await q("insert into clinics (id, name, rif) values ($1,$2,$3)", [clinicId, "Consultorio de Prueba", "J-00000000-0"]);
    const dentist = await insertUser(q, clinicId, "odontologo", { fullName: "Odontólogo de Prueba", ...DEMO_LOGIN });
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
