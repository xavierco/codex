import { UserError } from "./core";

const MAX_FILE_BYTES = 2 * 1024 * 1024;

/** El archivo del campo «file» de una importación: solo .xlsx o .csv de hasta 2 MB. */
export async function readUpload(form: FormData): Promise<{ xlsx: boolean; bytes: Buffer }> {
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) throw new UserError("Seleccione un archivo.");
  if (file.size > MAX_FILE_BYTES) throw new UserError("El archivo pesa más de 2 MB.");
  const name = file.name.toLowerCase();
  const xlsx = name.endsWith(".xlsx");
  if (!xlsx && !name.endsWith(".csv")) throw new UserError("Solo se aceptan archivos .xlsx o .csv.");
  return { xlsx, bytes: Buffer.from(await file.arrayBuffer()) };
}

/** UTF-8 primero; si aparecen caracteres de reemplazo, el archivo viene de Excel en Windows (windows-1252). */
export function decodeCsv(bytes: Buffer): string {
  const utf8 = new TextDecoder("utf-8").decode(bytes);
  return utf8.includes("�") ? new TextDecoder("windows-1252").decode(bytes) : utf8;
}
