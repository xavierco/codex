import { audit, newId, User, UserError } from "./core";
import { requireAdmin } from "./permisos";
import { sql, transaction } from "./db";
import { detectMime, MAX_FILE_BYTES } from "./documents";
import { dateKey, isDateKey } from "./time";

export const REPEATS = [
  { key: "no", label: "No se repite", months: 0 },
  { key: "mensual", label: "Cada mes", months: 1 },
  { key: "trimestral", label: "Cada 3 meses", months: 3 },
  { key: "semestral", label: "Cada 6 meses", months: 6 },
  { key: "anual", label: "Cada año", months: 12 },
] as const;
export const OBLIGATION_NOTICE_DAYS = 15;
export const DOCUMENT_NOTICE_DAYS = 60;

/** Propuestas según docs/01-obligaciones-venezuela.md. Las fechas se confirman con el contador. */
export const SUGGESTED = [
  { title: "Entregar al contador la relación de ventas y compras", due: "2027-01-10", repeats: "mensual", notes: "Fecha interna sugerida. Relación mensual de contribuyente formal." },
  { title: "Declaración informativa de IVA (Forma 30)", due: "2027-01-15", repeats: "trimestral", notes: "Confirme con su contador si le toca trimestral o semestral." },
  { title: "Declaración definitiva de ISLR", due: "2027-03-31", repeats: "anual", notes: "Hay una reforma sancionada el 21-12-2026: confirme si debe declarar." },
  { title: "Tener listo el medio para facturar (Providencia 00093)", due: "2027-04-19", repeats: "no", notes: "Portal o app del SENIAT, imprenta digital o máquina fiscal. Talonario solo como contingencia." },
] as const;

export type Obligation = { id: string; title: string; notes: string; due_on: string; repeats: string };
export type ClinicDocument = { id: string; title: string; category: string; expires_on: string | null; has_file: boolean; file_name: string | null };

export const DOCUMENT_CATEGORIES = [
  { key: "rif", label: "RIF" },
  { key: "permiso_sanitario", label: "Permiso sanitario MPPS" },
  { key: "licencia_municipal", label: "Licencia municipal" },
  { key: "soporte_contable", label: "Soportes contables" },
  { key: "declaracion_seniat", label: "Declaraciones SENIAT" },
  { key: "contrato", label: "Contratos" },
  { key: "otros", label: "Otros" },
] as const;

export const expiryState = (expires: string | null, today: string = dateKey()): "vencido" | "por_vencer" | "vigente" | null => {
  if (!expires) return null;
  const days = daysUntil(expires, today);
  return days < 0 ? "vencido" : days <= DOCUMENT_NOTICE_DAYS ? "por_vencer" : "vigente";
};

/** Un CSV no tiene firma: se exige la extensión y que sea texto sin bytes de control. */
function esCsv(file: Uint8Array, name: string): boolean {
  return /\.csv$/i.test(name) && !file.some((b) => b < 32 && b !== 9 && b !== 10 && b !== 13);
}

export function daysUntil(day: string, today: string = dateKey()): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/** Suma meses respetando fines de mes: 31-01 + 1 = 28-02. El día pedido se conserva si cabe. */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const total = y * 12 + (m - 1) + months;
  const [year, month] = [Math.floor(total / 12), (total % 12) + 1];
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  // Un vencimiento de fin de mes sigue siendo de fin de mes.
  const wasLast = d === new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(wasLast ? last : Math.min(d, last)).padStart(2, "0")}`;
}

export async function listObligations(user: User): Promise<Obligation[]> {
  requireAdmin(user);
  return sql<Obligation>(
    "select id, title, notes, to_char(due_on,'YYYY-MM-DD') as due_on, repeats from obligations where clinic_id=$1 and active order by due_on, title",
    [user.clinicId],
  );
}

export function addObligation(user: User, input: { title: string; due: string; repeats: string; notes: string }) {
  requireAdmin(user);
  const title = input.title.trim().slice(0, 160);
  if (title.length < 3) throw new UserError("Escriba qué hay que hacer.");
  if (!isDateKey(input.due)) throw new UserError("Elija la fecha límite.");
  if (!REPEATS.some((r) => r.key === input.repeats)) throw new UserError("Elija cada cuánto se repite.");
  return transaction(async (query) => {
    const id = newId("obl");
    await query("insert into obligations (id, clinic_id, title, notes, due_on, repeats) values ($1,$2,$3,$4,$5,$6)", [
      id, user.clinicId, title, input.notes.trim().slice(0, 500), input.due, input.repeats,
    ]);
    await audit(query, user, "obligacion_creada", "obligation", id);
  });
}

/** Agrega las propuestas que todavía no estén, sin duplicar. */
export async function addSuggested(user: User): Promise<number> {
  const existing = new Set((await listObligations(user)).map((o) => o.title));
  const missing = SUGGESTED.filter((s) => !existing.has(s.title));
  for (const s of missing) await addObligation(user, s);
  return missing.length;
}

export function completeObligation(user: User, id: string, dueOn: string) {
  requireAdmin(user);
  return transaction(async (query) => {
    const [row] = await query<{ due_on: string; repeats: string }>(
      "select to_char(due_on,'YYYY-MM-DD') as due_on, repeats from obligations where id=$1 and clinic_id=$2 and active for update",
      [id, user.clinicId],
    );
    // La fecha evita que un doble toque marque dos períodos.
    if (!row || row.due_on !== dueOn) throw new UserError("Esa obligación ya se había marcado.");
    await query("insert into obligation_completions (id, clinic_id, obligation_id, due_on, done_by) values ($1,$2,$3,$4,$5)", [
      newId("cum"), user.clinicId, id, dueOn, user.id,
    ]);
    const months = REPEATS.find((r) => r.key === row.repeats)!.months;
    if (months) await query("update obligations set due_on=$2 where id=$1", [id, addMonths(row.due_on, months)]);
    else await query("update obligations set active=false where id=$1", [id]);
    await audit(query, user, "obligacion_cumplida", "obligation", id, dueOn);
  });
}

export function removeObligation(user: User, id: string) {
  requireAdmin(user);
  return transaction(async (query) => {
    await query("update obligations set active=false where id=$1 and clinic_id=$2", [id, user.clinicId]);
    await audit(query, user, "obligacion_quitada", "obligation", id);
  });
}

export async function listClinicDocuments(user: User): Promise<ClinicDocument[]> {
  requireAdmin(user);
  return sql<ClinicDocument>(
    `select id, title, category, file_name, to_char(expires_on,'YYYY-MM-DD') as expires_on, content is not null as has_file from clinic_documents
     where clinic_id=$1 and not archived order by expires_on nulls last, title`,
    [user.clinicId],
  );
}

export function addClinicDocument(user: User, input: { title: string; expires: string; file?: Uint8Array; category?: string; fileName?: string }) {
  requireAdmin(user);
  const title = input.title.trim().slice(0, 120);
  if (title.length < 3) throw new UserError("Escriba el nombre del documento.");
  if (input.expires && !isDateKey(input.expires)) throw new UserError("La fecha de vencimiento no es válida.");
  const file = input.file?.length ? input.file : null;
  if (file && file.length > MAX_FILE_BYTES) throw new UserError("El archivo supera los 8 MB.");
  const fileName = (input.fileName ?? "").split(/[\\/]/).pop()!.replace(/[\u0000-\u001f"]/g, "").slice(0, 120);
  const mime = file ? (detectMime(file) ?? (esCsv(file, fileName) ? "text/csv" : null)) : null;
  if (file && !mime) throw new UserError("Solo se aceptan fotos (JPG, PNG, WEBP), PDF y CSV.");
  const category = input.category || "otros";
  if (!DOCUMENT_CATEGORIES.some((c) => c.key === category)) throw new UserError("Elija la categoría.");
  return transaction(async (query) => {
    const id = newId("doc");
    await query("insert into clinic_documents (id, clinic_id, title, expires_on, mime, content, created_by, category, file_name) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)", [
      id, user.clinicId, title, input.expires || null, mime, file, user.id, category, file ? fileName || null : null,
    ]);
    await audit(query, user, "documento_agregado", "clinic_document", id);
    return id;
  });
}

export function archiveClinicDocument(user: User, id: string) {
  requireAdmin(user);
  return transaction(async (query) => {
    await query("update clinic_documents set archived=true where id=$1 and clinic_id=$2", [id, user.clinicId]);
    await audit(query, user, "documento_archivado", "clinic_document", id);
  });
}

/** Borra el archivo de la base y deja la constancia de quién y cuándo. */
export function deleteClinicDocument(user: User, id: string) {
  requireAdmin(user);
  return transaction(async (query) => {
    const [row] = await query(
      `update clinic_documents set content=null, mime=null, file_name=null, archived=true, deleted_at=now(), deleted_by=$3
       where id=$1 and clinic_id=$2 and deleted_at is null returning id`,
      [id, user.clinicId, user.id],
    );
    if (!row) throw new UserError("Documento no encontrado.");
    await audit(query, user, "documento_borrado", "clinic_document", id);
  });
}

export async function readClinicDocument(user: User, id: string): Promise<{ title: string; mime: string; content: Uint8Array } | null> {
  requireAdmin(user);
  const rows = await sql<{ title: string; mime: string; content: Uint8Array }>(
    "select title, mime, content from clinic_documents where id=$1 and clinic_id=$2 and content is not null",
    [id, user.clinicId],
  );
  return rows[0] ?? null;
}

export function dueText(days: number): string {
  if (days < -1) return `venció hace ${-days} días`;
  if (days === -1) return "venció ayer";
  if (days === 0) return "vence hoy";
  return days === 1 ? "vence mañana" : `vence en ${days} días`;
}

/** Se calculan al mirar: no hay avisos guardados que se dupliquen. */
export async function paperworkAlerts(user: User, today: string = dateKey()): Promise<string[]> {
  requireAdmin(user);
  const obligations = (await listObligations(user))
    .filter((o) => daysUntil(o.due_on, today) <= OBLIGATION_NOTICE_DAYS)
    .map((o) => `${o.title}: ${dueText(daysUntil(o.due_on, today))}.`);
  const documents = (await listClinicDocuments(user))
    .filter((d) => d.expires_on && daysUntil(d.expires_on, today) <= DOCUMENT_NOTICE_DAYS)
    .map((d) => `${d.title}: ${dueText(daysUntil(d.expires_on!, today))}.`);
  return [...obligations, ...documents];
}
