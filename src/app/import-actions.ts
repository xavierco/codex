"use server";

import { UserError } from "@/lib/core";
import { requireAdmin } from "@/lib/permisos";
import {
  commitImport, ImportCounts, ImportItem, ImportRow, mapRows, MAX_IMPORT_ROWS, parseCsv, parseXlsx, previewImport,
} from "@/lib/patient-io";
import type { PatientInput } from "@/lib/patients";
import { requirePermiso } from "@/lib/guardas";

export type PreviewResult = { items: ImportItem[]; total: number; counts: ImportCounts; rowsJson: string };
export type PreviewState = { error?: string; preview?: PreviewResult };
export type CommitState = { error?: string; done?: { imported: number; existing: number; errors: number } };

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_ROWS_JSON = 5 * 1024 * 1024;
/** Cuántas filas de la vista previa se muestran en pantalla. */
const SHOW_LIMIT = 200;
const FIELDS = ["full_name", "id_type", "id_number", "birth_date", "sex", "phone", "email", "address", "guardian_name", "guardian_phone"] as const;

// Nunca se muestra ni se registra el contenido del archivo: solo este mensaje genérico.
const GENERIC = "No pude procesar el archivo. Revíselo e inténtelo de nuevo.";

/** UTF-8 primero; si aparecen caracteres de reemplazo, el archivo viene de Excel en Windows (windows-1252). */
function decodeCsv(bytes: Buffer): string {
  const utf8 = new TextDecoder("utf-8").decode(bytes);
  return utf8.includes("�") ? new TextDecoder("windows-1252").decode(bytes) : utf8;
}

/** Paso 1: lee el archivo y devuelve la vista previa. No escribe nada. */
export async function previewImportAction(_: PreviewState, form: FormData): Promise<PreviewState> {
  const user = await requirePermiso("previewImportAction");
  try {
    requireAdmin(user);
    const file = form.get("file");
    if (!(file instanceof File) || !file.size) throw new UserError("Seleccione un archivo.");
    if (file.size > MAX_FILE_BYTES) throw new UserError("El archivo pesa más de 2 MB.");
    const name = file.name.toLowerCase();
    const isXlsx = name.endsWith(".xlsx");
    if (!isXlsx && !name.endsWith(".csv")) throw new UserError("Solo se aceptan archivos .xlsx o .csv.");
    const bytes = Buffer.from(await file.arrayBuffer());
    const table = isXlsx ? parseXlsx(bytes) : parseCsv(decodeCsv(bytes));
    const rows = mapRows(table);
    const { items, counts } = await previewImport(user, rows);
    const invalid = new Set(items.filter((item) => item.status === "error").map((item) => item.line));
    const valid = rows.filter((row) => !invalid.has(row.line));
    return {
      preview: { items: items.slice(0, SHOW_LIMIT), total: items.length, counts, rowsJson: JSON.stringify(valid) },
    };
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    return { error: GENERIC };
  }
}

function parseRows(value: FormDataEntryValue | null): ImportRow[] {
  const invalid = () => new UserError("Los datos de la vista previa no son válidos. Vuelva a revisar el archivo.");
  if (typeof value !== "string" || value.length > MAX_ROWS_JSON) throw invalid();
  let data: unknown;
  try {
    data = JSON.parse(value);
  } catch {
    throw invalid();
  }
  if (!Array.isArray(data) || data.length > MAX_IMPORT_ROWS) throw invalid();
  return data.map((item: unknown) => {
    const { line, input } = (item ?? {}) as { line?: unknown; input?: unknown };
    if (typeof line !== "number" || !Number.isInteger(line) || !input || typeof input !== "object") throw invalid();
    const source = input as Record<string, unknown>;
    const patient = Object.fromEntries(FIELDS.map((key) => [key, typeof source[key] === "string" ? source[key] : ""])) as PatientInput;
    return { line, input: patient };
  });
}

/** Paso 2: vuelve a validar todo en el servidor y luego guarda solo los pacientes nuevos. */
export async function commitImportAction(_: CommitState, form: FormData): Promise<CommitState> {
  const user = await requirePermiso("commitImportAction");
  try {
    requireAdmin(user);
    const rows = parseRows(form.get("rows"));
    const { counts } = await commitImport(user, rows);
    return { done: { imported: counts.nuevo, existing: counts.existe, errors: counts.error } };
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    return { error: GENERIC };
  }
}
