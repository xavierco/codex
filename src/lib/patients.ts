import { audit, newId, User, UserError } from "./core";
import { requireClinico } from "./permisos";
import { Query, sql, transaction } from "./db";
import { ageOn, dateKey, isDateKey } from "./time";
import { ANTECEDENTS } from "./catalog";

export type Patient = {
  id: string;
  full_name: string;
  id_type: string | null;
  id_number: string | null;
  birth_date: string | null;
  sex: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  guardian_name: string | null;
  guardian_phone: string | null;
  provisional: boolean;
  whatsapp_opt_in: boolean | null;
};

export type ClinicalProfile = { antecedents: string[]; allergies: string; medications: string; antecedent_notes: string };

const PATIENT_COLUMNS = `id, full_name, id_type, id_number, to_char(birth_date,'YYYY-MM-DD') as birth_date, sex, phone, email, address,
  guardian_name, guardian_phone, provisional, whatsapp_opt_in`;

/** Devuelve el teléfono en formato internacional (+58…), o null si no es válido. */
export function normalizePhone(raw: string): string | null {
  const text = raw.replace(/[\s().-]/g, "");
  if (/^\+58\d{10}$/.test(text)) return text;
  if (/^58\d{10}$/.test(text)) return `+${text}`;
  if (/^0[24]\d{9}$/.test(text)) return `+58${text.slice(1)}`;
  if (/^(\+?57)?3\d{9}$/.test(text)) return `+57${text.replace(/^\+?57/, "")}`;
  if (/^\+(?!58)\d{8,15}$/.test(text)) return text;
  return null;
}

export function formatPhone(e164: string | null): string {
  if (!e164) return "";
  return /^\+58\d{10}$/.test(e164) ? `0${e164.slice(3, 6)}-${e164.slice(6)}` : e164;
}

export type PatientInput = Partial<Record<
  "full_name" | "id_type" | "id_number" | "birth_date" | "sex" | "phone" | "email" | "address" | "guardian_name" | "guardian_phone",
  string
>> & { whatsapp_opt_in?: boolean };

function clean(value: string | undefined, max = 200): string | null {
  const text = (value ?? "").trim().slice(0, max);
  return text || null;
}

export function parsePatient(input: PatientInput) {
  const full_name = clean(input.full_name, 120);
  if (!full_name || full_name.length < 3) throw new UserError("Escriba el nombre y apellido del paciente.");

  const id_type = clean(input.id_type, 1);
  let id_number = clean(input.id_number, 20)?.replace(/[.\s-]/g, "").toUpperCase() ?? null;
  if (id_number) {
    if (!id_type || !["V", "E", "P"].includes(id_type)) throw new UserError("Elija el tipo de documento (V, E o pasaporte).");
    if (id_type !== "P" && !/^\d{5,9}$/.test(id_number)) throw new UserError("La cédula debe tener entre 5 y 9 números.");
  }

  const birth_date = clean(input.birth_date, 10);
  if (birth_date && (!isDateKey(birth_date) || birth_date > dateKey() || ageOn(birth_date) > 120)) {
    throw new UserError("La fecha de nacimiento no es válida.");
  }

  const phoneOf = (value: string | undefined, label: string) => {
    const text = clean(value, 30);
    if (!text) return null;
    const phone = normalizePhone(text);
    if (!phone) throw new UserError(`El ${label} no es válido. Ejemplo: 0414-1234567.`);
    return phone;
  };

  return {
    full_name,
    id_type: id_number ? id_type : null,
    id_number,
    birth_date,
    sex: ["F", "M"].includes(input.sex ?? "") ? input.sex! : null,
    phone: phoneOf(input.phone, "teléfono"),
    email: clean(input.email, 120),
    address: clean(input.address),
    guardian_name: clean(input.guardian_name, 120),
    guardian_phone: phoneOf(input.guardian_phone, "teléfono del representante"),
    whatsapp_opt_in: input.whatsapp_opt_in ? true : null,
  };
}

async function assertUniqueId(query: Query, user: User, idType: string | null, idNumber: string | null, exceptId = "") {
  if (!idNumber) return;
  const found = await query<{ full_name: string }>(
    "select full_name from patients where clinic_id=$1 and id_type=$2 and id_number=$3 and id<>$4",
    [user.clinicId, idType, idNumber, exceptId],
  );
  if (found.length) throw new UserError(`Ya existe un paciente con ese documento: ${found[0].full_name}.`);
}

export async function insertPatient(query: Query, user: User, input: PatientInput, provisional = false): Promise<string> {
  const p = parsePatient(input);
  await assertUniqueId(query, user, p.id_type, p.id_number);
  const id = newId("pac");
  await query(
    `insert into patients (id, clinic_id, full_name, id_type, id_number, birth_date, sex, phone, email, address,
       guardian_name, guardian_phone, whatsapp_opt_in, provisional, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [id, user.clinicId, p.full_name, p.id_type, p.id_number, p.birth_date, p.sex, p.phone, p.email, p.address,
      p.guardian_name, p.guardian_phone, p.whatsapp_opt_in, provisional, user.id],
  );
  await audit(query, user, "paciente_creado", "patient", id);
  return id;
}

export function createPatient(user: User, input: PatientInput) {
  return transaction((query) => insertPatient(query, user, input));
}

export function updatePatient(user: User, id: string, input: PatientInput) {
  return transaction(async (query) => {
    const p = parsePatient(input);
    await assertUniqueId(query, user, p.id_type, p.id_number, id);
    const rows = await query(
      `update patients set full_name=$3, id_type=$4, id_number=$5, birth_date=$6, sex=$7, phone=$8, email=$9, address=$10,
         guardian_name=$11, guardian_phone=$12,
         -- Desmarcar la casilla es retirar el permiso; si nunca se preguntó, sigue así.
         whatsapp_opt_in = case when $13::boolean then true when whatsapp_opt_in is not null then false end,
         provisional=false, updated_at=now()
       where id=$1 and clinic_id=$2 returning id`,
      [id, user.clinicId, p.full_name, p.id_type, p.id_number, p.birth_date, p.sex, p.phone, p.email, p.address,
        p.guardian_name, p.guardian_phone, p.whatsapp_opt_in],
    );
    if (!rows.length) throw new UserError("Paciente no encontrado.");
    await audit(query, user, "paciente_editado", "patient", id);
  });
}

export async function getPatient(user: User, id: string, query: Query = sql): Promise<Patient | null> {
  const rows = await query<Patient>(`select ${PATIENT_COLUMNS} from patients where id=$1 and clinic_id=$2`, [id, user.clinicId]);
  return rows[0] ?? null;
}

const ACCENTS = "translate(lower(full_name),'áéíóúüñ','aeiouun')";

export async function searchPatients(user: User, term: string): Promise<Patient[]> {
  const text = term.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[%_\\]/g, "");
  if (!text) {
    return sql<Patient>(`select ${PATIENT_COLUMNS} from patients where clinic_id=$1 order by updated_at desc limit 50`, [user.clinicId]);
  }
  const digits = text.replace(/\D/g, "").replace(/^0/, "");
  return sql<Patient>(
    `select ${PATIENT_COLUMNS} from patients
     where clinic_id=$1 and (${ACCENTS} like $2 or ($3 <> '' and (id_number like $4 or phone like $4)))
     order by full_name limit 50`,
    [user.clinicId, `%${text}%`, digits.length >= 4 ? digits : "", `%${digits}%`],
  );
}

export async function getClinicalProfile(user: User, patientId: string): Promise<ClinicalProfile> {
  requireClinico(user);
  const rows = await sql<ClinicalProfile>(
    "select antecedents, allergies, medications, antecedent_notes from patients where id=$1 and clinic_id=$2",
    [patientId, user.clinicId],
  );
  if (!rows.length) throw new UserError("Paciente no encontrado.");
  return rows[0];
}

export function saveClinicalProfile(user: User, patientId: string, profile: ClinicalProfile) {
  requireClinico(user);
  const known = new Set(ANTECEDENTS.map((a) => a.key));
  const next: ClinicalProfile = {
    antecedents: profile.antecedents.filter((a) => known.has(a)),
    allergies: profile.allergies.trim().slice(0, 500),
    medications: profile.medications.trim().slice(0, 500),
    antecedent_notes: profile.antecedent_notes.trim().slice(0, 2000),
  };
  return transaction(async (query) => {
    const previous = await query<ClinicalProfile>(
      "select antecedents, allergies, medications, antecedent_notes from patients where id=$1 and clinic_id=$2",
      [patientId, user.clinicId],
    );
    if (!previous.length) throw new UserError("Paciente no encontrado.");
    await query(
      "update patients set antecedents=$3, allergies=$4, medications=$5, antecedent_notes=$6, updated_at=now() where id=$1 and clinic_id=$2",
      [patientId, user.clinicId, next.antecedents, next.allergies, next.medications, next.antecedent_notes],
    );
    // La versión anterior queda en la bitácora: nada de la historia se pierde.
    await audit(query, user, "antecedentes_editados", "patient", patientId, JSON.stringify(previous[0]));
  });
}
