import { audit, newId, sha256, User, UserError } from "./core";
import { nombreDeEntonces } from "./nombres";
import { esClinico, requireClinico } from "./permisos";
import { sql, transaction } from "./db";
import { detectExcel } from "./patient-io";
import { isDateKey } from "./time";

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
  requireClinico(user);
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
  requireClinico(user);
  return sql<Attachment>(
    `select id, kind, title, mime, size_bytes, from_patient, created_at from attachments
     where clinic_id=$1 and patient_id=$2 and doc_id is null order by created_at desc`,
    [user.clinicId, patientId],
  );
}

export const MAX_HOJAS = 40;

/** Quita EXIF (con el GPS), XMP y comentarios de un JPEG. La app ya la recodifica en el teléfono; esto no confía en eso. */
export function sinMetadatos(jpeg: Uint8Array): Uint8Array {
  const partes = [jpeg.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= jpeg.length && jpeg[i] === 0xff && jpeg[i + 1] !== 0xda) {
    const marca = jpeg[i + 1];
    const fin = i + 2 + ((jpeg[i + 2] << 8) | jpeg[i + 3]);
    if (!((marca >= 0xe1 && marca <= 0xef) || marca === 0xfe)) partes.push(jpeg.subarray(i, fin));
    i = fin;
  }
  partes.push(jpeg.subarray(i));
  return Buffer.concat(partes);
}

export type HojaInput = { docId: string; page: number; total: number; title: string; date: string; bytes: Uint8Array; name?: string };

/** El nombre con que se subió, sin rutas ni caracteres que lo disfracen, y con la extensión de lo que de verdad es. */
function nombreExcel(escrito: string, mime: string): string {
  const base = escrito.split(/[\\/]/).pop()!
    .replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069"<>:|?*]/g, "")
    .replace(/\.(xlsx|xlsm|xlsb|xls)$/i, "").trim().slice(0, 100);
  return `${base || "Archivo"}.${mime === "application/vnd.ms-excel" ? "xls" : "xlsx"}`;
}

/**
 * Una hoja de un documento en papel (foto JPEG, PDF o Excel sin macros). Se sube de a una para poder reintentar: repetir la misma hoja
 * no la duplica.
 */
export function addPaperPage(user: User, patientId: string, input: HojaInput) {
  requireClinico(user);
  return guardarHoja(user, patientId, input);
}

/** La asistente entrega hojas sin poder ver nada de la historia: solo agrega, y solo a sus propias cargas. */
export function subirPapel(user: User, patientId: string, input: HojaInput) {
  return guardarHoja(user, patientId, input);
}

/** Lo único que puede saber de lo que subió: ni identificadores, ni contenido, ni lo de otros. */
export async function misCargas(user: User, patientId: string) {
  return sql<{ title: string; created_at: Date; hojas: number; total: number; anulada: boolean }>(
    `select min(title) as title, min(created_at) as created_at, count(*)::int as hojas, max(doc_total)::int as total,
       exists(select 1 from paper_voids v where v.clinic_id=$1 and v.doc_id=a.doc_id) as anulada
     from attachments a where clinic_id=$1 and patient_id=$2 and created_by=$3 and doc_id is not null group by doc_id order by min(created_at) desc`,
    [user.clinicId, patientId, user.id],
  );
}

function guardarHoja(user: User, patientId: string, input: HojaInput) {
  const { docId, page, total } = input;
  if (!/^[a-f0-9]{24}$/.test(docId) || !Number.isInteger(page) || !Number.isInteger(total) || page < 1 || page > total || total > MAX_HOJAS) {
    throw new UserError(`Un documento admite de 1 a ${MAX_HOJAS} hojas.`);
  }
  if (!input.bytes.length) throw new UserError("Seleccione un archivo.");
  if (input.bytes.length > MAX_FILE_BYTES) throw new UserError("La hoja supera los 8 MB.");
  const excel = detectExcel(input.bytes);
  const mime = excel ?? detectMime(input.bytes);
  if (!excel && mime !== "image/jpeg" && mime !== "application/pdf") throw new UserError("Solo se aceptan fotos, PDF y Excel (.xlsx o .xls, sin macros).");
  const fileName = excel ? nombreExcel(input.name ?? "", excel) : null;
  const bytes = mime === "image/jpeg" ? sinMetadatos(input.bytes) : input.bytes;
  const title = input.title.trim().slice(0, 120) || "Historia en papel";
  if (input.date && !isDateKey(input.date)) throw new UserError("La fecha no es válida.");
  return transaction(async (query) => {
    const found = await query("select 1 from patients where id=$1 and clinic_id=$2", [patientId, user.clinicId]);
    if (!found.length) throw new UserError("Paciente no encontrado.");
    const ajeno = await query("select 1 from attachments where clinic_id=$1 and doc_id=$2 and patient_id<>$3 limit 1", [user.clinicId, docId, patientId]);
    if (ajeno.length) throw new UserError("Ese documento es de otro paciente.");
    if ((await query("select 1 from paper_voids where clinic_id=$1 and doc_id=$2", [user.clinicId, docId])).length) {
      throw new UserError("Esa carga está anulada: empiece una nueva.");
    }
    // Quien no ve la historia no puede añadir hojas a un documento de otro.
    if (!esClinico(user) && (await query("select 1 from attachments where clinic_id=$1 and doc_id=$2 and created_by<>$3 limit 1", [user.clinicId, docId, user.id])).length) {
      throw new UserError("Ese documento no se puede cambiar.");
    }
    const id = newId("arc");
    const [nueva] = await query(
      `insert into attachments (id, clinic_id, patient_id, kind, title, mime, size_bytes, sha256, content, created_by, doc_id, page, doc_total, doc_date, file_name)
       values ($1,$2,$3,'documento',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       on conflict (clinic_id, doc_id, page) where doc_id is not null do nothing returning id`,
      [id, user.clinicId, patientId, title, mime, bytes.length, sha256(bytes), bytes, user.id, docId, page, total, input.date || null, fileName],
    );
    if (nueva) await audit(query, user, "archivo_subido", "attachment", id, `historia en papel, hoja ${page} de ${total}`);
  });
}

/** Vacíos mientras la carga esté vigente. */
type Anulacion = { anulada_por: string | null; anulada_en: Date | null; motivo: string | null };
export type Documento = { doc_id: string; title: string; doc_date: string | null; created_at: Date; hojas: number; total: number; archivos: string | null; subido_por: string } & Anulacion;

const SUBIDO_POR = nombreDeEntonces("u.id", "u.full_name", "a.created_at");
const ANULACION = `left join paper_voids v on v.clinic_id=a.clinic_id and v.doc_id=a.doc_id left join users x on x.id=v.voided_by`;
const ANULADA_POR = nombreDeEntonces("x.id", "x.full_name", "v.voided_at");

/** La carga no se borra: sale de la vista normal y queda en «Ver anuladas» con quién, cuándo y por qué. */
export function anularPapel(user: User, patientId: string, docId: string, motivo: string) {
  requireClinico(user);
  const reason = motivo.trim().slice(0, 300);
  if (reason.length < 3) throw new UserError("Escriba el motivo de la anulación.");
  return transaction(async (query) => {
    const found = await query("select 1 from attachments where clinic_id=$1 and patient_id=$2 and doc_id=$3 limit 1", [user.clinicId, patientId, docId]);
    if (!found.length) throw new UserError("Esa carga no existe.");
    const [nueva] = await query(
      "insert into paper_voids (clinic_id, doc_id, patient_id, reason, voided_by) values ($1,$2,$3,$4,$5) on conflict do nothing returning doc_id",
      [user.clinicId, docId, patientId, reason, user.id],
    );
    if (!nueva) throw new UserError("Esa carga ya está anulada.");
    await audit(query, user, "papel_anulado", "paper_doc", docId, reason);
  });
}

export async function listPaperDocs(user: User, patientId: string, anuladas = false): Promise<Documento[]> {
  requireClinico(user);
  return sql<Documento>(
    `select a.doc_id, min(a.title) as title, to_char(min(a.doc_date),'YYYY-MM-DD') as doc_date, min(a.created_at) as created_at, count(*)::int as hojas, max(a.doc_total)::int as total,
       string_agg(a.file_name, ', ' order by a.page) as archivos, min(${SUBIDO_POR}) as subido_por,
       min(${ANULADA_POR}) as anulada_por, min(v.voided_at) as anulada_en, min(v.reason) as motivo
     from attachments a join users u on u.id=a.created_by ${ANULACION}
     where a.clinic_id=$1 and a.patient_id=$2 and a.doc_id is not null and (v.doc_id is not null) = $3 group by a.doc_id order by coalesce(min(a.doc_date), min(a.created_at)::date) desc, min(a.created_at) desc`,
    [user.clinicId, patientId, anuladas],
  );
}

export async function paperPages(user: User, patientId: string, docId: string) {
  requireClinico(user);
  return sql<{ id: string; page: number; mime: string; title: string; total: number; doc_date: string | null; created_at: Date; file_name: string | null; subido_por: string } & Anulacion>(
    `select a.id, a.page, a.mime, a.title, a.file_name, a.doc_total as total, to_char(a.doc_date,'YYYY-MM-DD') as doc_date, a.created_at, ${SUBIDO_POR} as subido_por,
       ${ANULADA_POR} as anulada_por, v.voided_at as anulada_en, v.reason as motivo
     from attachments a join users u on u.id=a.created_by ${ANULACION} where a.clinic_id=$1 and a.patient_id=$2 and a.doc_id=$3 order by a.page`,
    [user.clinicId, patientId, docId],
  );
}

export async function readAttachment(user: User, id: string): Promise<{ title: string; mime: string; content: Uint8Array; file_name: string | null } | null> {
  requireClinico(user);
  const rows = await sql<{ title: string; mime: string; content: Uint8Array; file_name: string | null }>(
    "select title, mime, content, file_name from attachments where id=$1 and clinic_id=$2",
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
  requireClinico(user);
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
  requireClinico(user);
  return sql<Consent>(
    `select id, title, body, signer_name, signer_id_number, relationship, signature_png, hash, signed_at from consents
     where clinic_id=$1 and patient_id=$2 order by signed_at desc`,
    [user.clinicId, patientId],
  );
}
