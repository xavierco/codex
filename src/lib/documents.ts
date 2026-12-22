import { audit, newId, requireDentist, sha256, User, UserError } from "./core";
import { sql, transaction } from "./db";

export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const FILE_KINDS = [
  { key: "radiografia", label: "Radiografía" },
  { key: "foto", label: "Foto clínica" },
  { key: "documento", label: "Documento o examen" },
];

/** El tipo se decide por el contenido, no por el nombre ni por lo que diga el navegador. */
export function detectMime(bytes: Uint8Array): string | null {
  const starts = (...sig: number[]) => sig.every((v, i) => bytes[i] === v);
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (starts(0x25, 0x50, 0x44, 0x46)) return "application/pdf";
  if (starts(0x52, 0x49, 0x46, 0x46) && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

export type Attachment = { id: string; kind: string; title: string; mime: string; size_bytes: number; from_patient: boolean; created_at: Date };

export function addAttachment(user: User, patientId: string, input: { kind: string; title: string; fromPatient: boolean; bytes: Uint8Array }) {
  requireDentist(user);
  if (!FILE_KINDS.some((k) => k.key === input.kind)) throw new UserError("Elija el tipo de archivo.");
  if (!input.bytes.length) throw new UserError("Seleccione un archivo.");
  if (input.bytes.length > MAX_FILE_BYTES) throw new UserError("El archivo supera los 8 MB.");
  const mime = detectMime(input.bytes);
  if (!mime) throw new UserError("Solo se aceptan fotos (JPG, PNG, WEBP) y PDF.");
  const title = input.title.trim().slice(0, 120) || FILE_KINDS.find((k) => k.key === input.kind)!.label;
  return transaction(async (query) => {
    const found = await query("select 1 from patients where id=$1 and clinic_id=$2", [patientId, user.clinicId]);
    if (!found.length) throw new UserError("Paciente no encontrado.");
    const id = newId("arc");
    await query(
      `insert into attachments (id, clinic_id, patient_id, kind, title, mime, size_bytes, sha256, content, from_patient, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [id, user.clinicId, patientId, input.kind, title, mime, input.bytes.length, sha256(input.bytes), input.bytes, input.fromPatient, user.id],
    );
    await audit(query, user, "archivo_subido", "attachment", id);
    return id;
  });
}

export async function listAttachments(user: User, patientId: string): Promise<Attachment[]> {
  requireDentist(user);
  return sql<Attachment>(
    `select id, kind, title, mime, size_bytes, from_patient, created_at from attachments
     where clinic_id=$1 and patient_id=$2 order by created_at desc`,
    [user.clinicId, patientId],
  );
}

export async function readAttachment(user: User, id: string): Promise<{ title: string; mime: string; content: Uint8Array } | null> {
  requireDentist(user);
  const rows = await sql<{ title: string; mime: string; content: Uint8Array }>(
    "select title, mime, content from attachments where id=$1 and clinic_id=$2",
    [id, user.clinicId],
  );
  return rows[0] ?? null;
}

export type Consent = {
  id: string; title: string; body: string; signer_name: string; signer_id_number: string;
  relationship: string; signature_png: string; hash: string; signed_at: Date;
};

export type ConsentInput = { title: string; body: string; signerName: string; signerId: string; relationship: string; signature: string };

export function signConsent(user: User, patientId: string, input: ConsentInput) {
  requireDentist(user);
  const title = input.title.trim().slice(0, 160);
  const body = input.body.trim().slice(0, 6000);
  const signerName = input.signerName.trim().slice(0, 120);
  const signerId = input.signerId.trim().slice(0, 20);
  const relationship = input.relationship === "representante" ? "representante" : "paciente";
  if (!title || !body) throw new UserError("El consentimiento está incompleto.");
  if (!signerName || !signerId) throw new UserError("Escriba el nombre y la cédula de quien firma.");
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(input.signature) || input.signature.length > 400_000) {
    throw new UserError("Falta la firma.");
  }
  return transaction(async (query) => {
    const found = await query<{ minor: boolean | null }>(
      "select birth_date > current_date - interval '18 years' as minor from patients where id=$1 and clinic_id=$2",
      [patientId, user.clinicId],
    );
    if (!found.length) throw new UserError("Paciente no encontrado.");
    if (found[0].minor && relationship !== "representante") throw new UserError("El paciente es menor de edad: debe firmar su representante.");
    const id = newId("con");
    await query(
      `insert into consents (id, clinic_id, patient_id, title, body, signer_name, signer_id_number, relationship, signature_png, hash, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [id, user.clinicId, patientId, title, body, signerName, signerId, relationship, input.signature,
        sha256(JSON.stringify([patientId, title, body, signerName, signerId, relationship, input.signature])), user.id],
    );
    await audit(query, user, "consentimiento_firmado", "consent", id);
    return id;
  });
}

export async function listConsents(user: User, patientId: string): Promise<Consent[]> {
  requireDentist(user);
  return sql<Consent>(
    `select id, title, body, signer_name, signer_id_number, relationship, signature_png, hash, signed_at from consents
     where clinic_id=$1 and patient_id=$2 order by signed_at desc`,
    [user.clinicId, patientId],
  );
}
