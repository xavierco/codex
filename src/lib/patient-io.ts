import { inflateRawSync } from "node:zlib";
import { audit, User, UserError } from "./core";
import { requireAdmin } from "./permisos";
import { Query, sql, transaction } from "./db";
import { formatPhone, insertPatient, parsePatient, PatientInput } from "./patients";
import type { Sheet } from "./xlsx";

/** Cabecera exacta de la plantilla de pacientes (orden de columnas). */
export const PATIENT_HEADER = [
  "Nombre completo",
  "Tipo de documento (V/E/P)",
  "Número de documento",
  "Fecha de nacimiento (AAAA-MM-DD)",
  "Sexo (F/M)",
  "Teléfono",
  "Correo",
  "Dirección",
  "Representante (si es menor)",
  "Teléfono del representante",
];

export const MAX_IMPORT_ROWS = 2000;

export type ImportRow = { line: number; input: PatientInput };
export type ImportStatus = "nuevo" | "existe" | "error";
export type ImportItem = { line: number; status: ImportStatus; message: string; name: string };
export type ImportCounts = { nuevo: number; existe: number; error: number };

/* ---------- Exportación ---------- */

/** Evita que una celda se interprete como fórmula al abrirla en una hoja de cálculo. */
export function guardFormula(value: string): string {
  return /^([=@\t]|[+-](?!\d))/.test(value) ? `'${value}` : value;
}

export async function exportRows(user: User): Promise<string[][]> {
  requireAdmin(user);
  const rows = await sql<{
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
  }>(
    `select full_name, id_type, id_number, to_char(birth_date,'YYYY-MM-DD') as birth_date, sex, phone, email, address,
       guardian_name, guardian_phone
     from patients where clinic_id=$1 and provisional=false order by full_name`,
    [user.clinicId],
  );
  return rows.map((r) => [
    r.full_name,
    r.id_type ?? "",
    r.id_number ?? "",
    r.birth_date ?? "",
    r.sex ?? "",
    formatPhone(r.phone),
    r.email ?? "",
    r.address ?? "",
    r.guardian_name ?? "",
    formatPhone(r.guardian_phone),
  ]);
}

/** Exporta los pacientes y deja constancia en la auditoría. Solo el odontólogo. */
export async function exportPatients(user: User): Promise<string[][]> {
  requireAdmin(user);
  const rows = await exportRows(user);
  await transaction((query) => audit(query, user, "exportar_pacientes", "patient", "", String(rows.length)));
  return rows;
}

export function exportSheet(rows: string[][]): Sheet {
  return {
    name: "Pacientes",
    header: PATIENT_HEADER,
    rows: rows.map((row) => row.map((cell) => guardFormula(cell))),
  };
}

export function toCsv(header: string[], rows: string[][]): string {
  const line = (cells: string[]) =>
    cells.map((cell) => (/[";\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(";");
  const body = [line(header), ...rows.map((row) => line(row.map(guardFormula)))].join("\r\n");
  return `﻿${body}\r\n`;
}

/* ---------- Lectura CSV ---------- */

function countOutsideQuotes(line: string, delimiter: string): number {
  let quoted = false;
  let count = 0;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === delimiter) count++;
  }
  return count;
}

function detectDelimiter(text: string): string {
  const first = text.split(/\r\n|\n|\r/)[0] ?? "";
  let best = ";";
  let bestCount = -1;
  for (const delimiter of [";", ",", "\t"]) {
    const count = countOutsideQuotes(first, delimiter);
    if (count > bestCount) {
      best = delimiter;
      bestCount = count;
    }
  }
  return best;
}

export function parseCsv(text: string, separator?: string, keepBlank = false): string[][] {
  const src = text.replace(/^﻿/, "");
  const delimiter = separator ?? detectDelimiter(src);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === "") {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      if (ch === "\r" && src[i + 1] === "\n") i++;
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return keepBlank ? rows : rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

/* ---------- Lectura XLSX (sin dependencias) ---------- */

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_PART_BYTES = 20 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 200;
const MAX_SHEET_ROWS = 20000;
const MAX_SHEET_COLUMNS = 256;

const badFile = () => new UserError("No pude leer el archivo. Guárdelo como .xlsx o .csv e inténtelo de nuevo.");
const tooBig = () => new UserError("El archivo es demasiado grande o está demasiado comprimido.");

type ZipEntry = { name: string; method: number; compressed: number; size: number; offset: number };

function readCentralDirectory(buf: Buffer): ZipEntry[] {
  const minOffset = Math.max(0, buf.length - 22 - 0xffff);
  let end = -1;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw badFile();
  const count = buf.readUInt16LE(end + 10);
  const dirOffset = buf.readUInt32LE(end + 16);
  if (count > MAX_ZIP_ENTRIES) throw new UserError("El archivo tiene demasiadas partes.");
  if (count === 0xffff || dirOffset === 0xffffffff) throw badFile(); // ZIP64 no se soporta
  const entries: ZipEntry[] = [];
  let p = dirOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw badFile();
    const nameLength = buf.readUInt16LE(p + 28);
    const extraLength = buf.readUInt16LE(p + 30);
    const commentLength = buf.readUInt16LE(p + 32);
    entries.push({
      name: buf.toString("utf8", p + 46, p + 46 + nameLength),
      method: buf.readUInt16LE(p + 10),
      compressed: buf.readUInt32LE(p + 20),
      size: buf.readUInt32LE(p + 24),
      offset: buf.readUInt32LE(p + 42),
    });
    p += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function readEntry(buf: Buffer, entry: ZipEntry): Buffer {
  if (entry.size > MAX_PART_BYTES) throw tooBig();
  const p = entry.offset;
  if (p + 30 > buf.length || buf.readUInt32LE(p) !== 0x04034b50) throw badFile();
  const start = p + 30 + buf.readUInt16LE(p + 26) + buf.readUInt16LE(p + 28);
  if (start + entry.compressed > buf.length) throw badFile();
  const data = buf.subarray(start, start + entry.compressed);
  if (entry.method === 0) return data;
  if (entry.method !== 8) throw new UserError("El archivo usa una compresión no soportada.");
  try {
    return inflateRawSync(data, { maxOutputLength: MAX_PART_BYTES });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") throw tooBig();
    throw badFile();
  }
}

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (_, e: string) => {
    if (e[0] === "#") {
      const codePoint = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : "";
    }
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[e];
  });
}

function xmlAttr(tag: string, name: string): string | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\s${escaped}="([^"]*)"`).exec(tag)?.[1];
}

function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function parseSharedStrings(xml: string): string[] {
  return [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((si) =>
    [...si[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => decodeXml(t[1])).join(""),
  );
}

type NumericCell = (value: string, style: number, row: number, col: number) => string;

function parseSheet(xml: string, shared: string[], numeric?: NumericCell): string[][] {
  const data = /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/.exec(xml)?.[1] ?? "";
  const grid = new Map<number, string[]>();
  let width = 0;
  let cursorRow = 1;
  let cursorCol = -1;
  for (const m of data.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const attrs = m[1];
    const body = m[2] ?? "";
    const ref = /\br="([A-Z]+)(\d+)"/.exec(attrs);
    let row = cursorRow;
    let col = cursorCol + 1;
    if (ref) {
      col = columnIndex(ref[1]);
      row = Number(ref[2]);
    }
    cursorRow = row;
    cursorCol = col;
    if (row > MAX_SHEET_ROWS) throw new UserError("La hoja tiene demasiadas filas.");
    if (col >= MAX_SHEET_COLUMNS) throw new UserError("La hoja tiene demasiadas columnas.");

    const type = xmlAttr(attrs, "t");
    let value = "";
    if (type === "inlineStr") {
      value = [...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => decodeXml(t[1])).join("");
    } else {
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      if (v !== undefined) value = type === "s" ? (shared[Number(v)] ?? "") : decodeXml(v);
      if (v !== undefined && numeric && (type === undefined || type === "n")) value = numeric(value, Number(xmlAttr(attrs, "s") ?? 0), row - 1, col);
    }
    if (!grid.has(row)) grid.set(row, []);
    grid.get(row)![col] = value;
    width = Math.max(width, col + 1);
  }
  const lastRow = Math.max(0, ...grid.keys());
  const table: string[][] = [];
  for (let r = 1; r <= lastRow; r++) {
    const cells = grid.get(r) ?? [];
    table.push(Array.from({ length: width }, (_, c) => cells[c] ?? ""));
  }
  return table;
}

/** Abre un .xlsx: sus hojas en orden (nombre y parte) y cómo leerlas. */
function openXlsx(buffer: Buffer) {
  if (buffer.length > MAX_FILE_BYTES) throw new UserError("El archivo pesa más de 2 MB.");
  const entries = readCentralDirectory(buffer);
  const byName = new Map(entries.map((e) => [e.name, e]));
  const read = (name: string): string | undefined => {
    const entry = byName.get(name);
    return entry ? readEntry(buffer, entry).toString("utf8") : undefined;
  };

  const workbook = read("xl/workbook.xml") ?? "";
  const rels = (read("xl/_rels/workbook.xml.rels") ?? "").match(/<Relationship\b[^>]*>/g) ?? [];
  const sheets = (workbook.match(/<sheet\b[^>]*>/g) ?? []).map((sheetTag) => {
    const rid = xmlAttr(sheetTag, "r:id");
    const relTag = rels.find((tag) => xmlAttr(tag, "Id") === rid);
    const relTarget = relTag ? xmlAttr(relTag, "Target") : undefined;
    const target = relTarget ? (relTarget.startsWith("/") ? relTarget.slice(1) : `xl/${relTarget}`) : undefined;
    const hidden = /hidden/i.test(xmlAttr(sheetTag, "state") ?? "");
    return { name: decodeXml(xmlAttr(sheetTag, "name") ?? ""), target, hidden };
  });
  return { sheets, read, shared: () => parseSharedStrings(read("xl/sharedStrings.xml") ?? "") };
}

const FIRST_SHEET = "xl/worksheets/sheet1.xml";
const noSheet = () => new UserError("No encuentro la primera hoja del archivo.");

/** Lee la primera hoja de un .xlsx y devuelve sus filas como texto (fila 1 = índice 0). */
export function parseXlsx(buffer: Buffer): string[][] {
  const { sheets, read, shared } = openXlsx(buffer);
  const sheetXml = read(sheets[0]?.target ?? FIRST_SHEET);
  if (sheetXml === undefined) throw noSheet();
  return parseSheet(sheetXml, shared());
}

/** Formato numérico de cada estilo de celda (atributo «s»); los integrados de Excel no traen texto. */
function numberFormats(xml: string): string[] {
  const custom = new Map((xml.match(/<numFmt\b[^>]*>/g) ?? []).map((tag) => [xmlAttr(tag, "numFmtId"), decodeXml(xmlAttr(tag, "formatCode") ?? "")]));
  const styles = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1] ?? "";
  return (styles.match(/<xf\b[^>]*>/g) ?? []).map((tag) => custom.get(xmlAttr(tag, "numFmtId")) ?? "");
}

export type XlsxSheet = { name: string; table: string[][] | null; formats: Record<number, Record<number, string>> };

/**
 * Las primeras 10 hojas visibles de un .xlsx; `numeric` reescribe las celdas numéricas y `formats` trae su formato
 * (por fila y columna). Entre todas no pasan del tope de una parte. Una hoja que no se puede leer queda sin tabla;
 * si ninguna se puede, se informa el error.
 */
export function parseXlsxSheets(buffer: Buffer, numeric: (value: string) => string): XlsxSheet[] {
  const { sheets, read, shared } = openXlsx(buffer);
  const strings = shared();
  const codes = numberFormats(read("xl/styles.xml") ?? "");
  const visible = sheets.filter((sheet) => !sheet.hidden);
  let total = 0;
  let failure: UserError | undefined;
  const list = (visible.length ? visible : [{ name: "", target: FIRST_SHEET }]).slice(0, 10).map(({ name, target }): XlsxSheet => {
    const formats: XlsxSheet["formats"] = {};
    try {
      const xml = read(target ?? FIRST_SHEET);
      if (xml === undefined) throw noSheet();
      total += xml.length;
      if (total > MAX_PART_BYTES) throw tooBig();
      const table = parseSheet(xml, strings, (value, style, row, col) => {
        if (codes[style]) (formats[row] ??= {})[col] = codes[style];
        return numeric(value);
      });
      return { name, table, formats };
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      failure ??= error;
      return { name, table: null, formats };
    }
  });
  if (failure && list.every((sheet) => !sheet.table)) throw failure;
  return list;
}

/* ---------- Mapeo de columnas ---------- */

type Field = "full_name" | "id_type" | "id_number" | "birth_date" | "sex" | "phone" | "email" | "address" | "guardian_name" | "guardian_phone";

const SYNONYMS = new Map<string, Field>([
  ["nombre", "full_name"],
  ["nombre completo", "full_name"],
  ["paciente", "full_name"],
  ["nombres y apellidos", "full_name"],
  ["nombres", "full_name"],
  ["tipo de documento", "id_type"],
  ["tipo", "id_type"],
  ["numero de documento", "id_number"],
  ["documento", "id_number"],
  ["cedula", "id_number"],
  ["ci", "id_number"],
  ["cedula de identidad", "id_number"],
  ["fecha de nacimiento", "birth_date"],
  ["nacimiento", "birth_date"],
  ["fecha nac", "birth_date"],
  ["sexo", "sex"],
  ["genero", "sex"],
  ["telefono", "phone"],
  ["telefono celular", "phone"],
  ["celular", "phone"],
  ["movil", "phone"],
  ["correo", "email"],
  ["correo electronico", "email"],
  ["email", "email"],
  ["direccion", "address"],
  ["representante", "guardian_name"],
  ["nombre del representante", "guardian_name"],
  ["telefono del representante", "guardian_phone"],
  ["telefono representante", "guardian_phone"],
]);

/** Minúsculas, sin acentos, sin texto entre paréntesis y sin espacios sobrantes. */
function normalizeHeader(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Serial de Excel (época 1900, con el desfase habitual) a AAAA-MM-DD. */
function excelSerialToDate(serial: number): string {
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000).toISOString().slice(0, 10);
}

function birthDateOf(raw: string): string {
  if (/^\d+(\.\d+)?$/.test(raw)) {
    const serial = Number(raw);
    if (serial >= 5000 && serial <= 80000) return excelSerialToDate(serial); // un año suelto (p. ej. 1990) no es una fecha: se rechaza después
  }
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  return raw;
}

/** Convierte una tabla (fila 1 = cabecera) en entradas de paciente con su número de fila. */
export function mapRows(table: string[][]): ImportRow[] {
  const nonEmpty = table.map((cells, i) => ({ cells, line: i + 1 })).filter((r) => r.cells.some((c) => c.trim() !== ""));
  if (!nonEmpty.length) throw new UserError("El archivo está vacío.");

  const columns = new Map<Field, number>();
  nonEmpty[0].cells.map(normalizeHeader).forEach((name, index) => {
    const field = SYNONYMS.get(name);
    if (field && !columns.has(field)) columns.set(field, index);
  });
  if (!columns.has("full_name")) {
    throw new UserError("No encuentro la columna «Nombre completo». Use la plantilla de pacientes o agregue esa cabecera.");
  }

  const data = nonEmpty.slice(1);
  if (data.length > MAX_IMPORT_ROWS) {
    throw new UserError(`El archivo tiene ${data.length} filas. El máximo es ${MAX_IMPORT_ROWS} pacientes por archivo.`);
  }

  return data.map(({ cells, line }) => {
    const get = (field: Field): string => {
      const index = columns.get(field);
      return index === undefined ? "" : (cells[index] ?? "").trim();
    };
    let idType = get("id_type").toUpperCase();
    let idNumber = get("id_number");
    const prefixed = /^([VEP])[-\s]?(\d[\d.\-\s]*)$/i.exec(idNumber);
    if (!idType && prefixed) {
      idType = prefixed[1].toUpperCase();
      idNumber = prefixed[2];
    }
    const input: PatientInput = {
      full_name: get("full_name"),
      id_type: idType,
      id_number: idNumber,
      birth_date: birthDateOf(get("birth_date")),
      sex: get("sex").toUpperCase(),
      phone: get("phone"),
      email: get("email"),
      address: get("address"),
      guardian_name: get("guardian_name"),
      guardian_phone: get("guardian_phone"),
    };
    return { line, input };
  });
}

/* ---------- Vista previa e importación ---------- */

const docKey = (idType: string | null, idNumber: string) => `${idType}:${idNumber}`;

/** Valida todas las filas; una sola consulta para los documentos de la clínica. */
async function analyze(query: Query, user: User, rows: ImportRow[]) {
  const checked = rows.map((row) => {
    try {
      return { row, patient: parsePatient(row.input), error: null as string | null };
    } catch (error) {
      if (error instanceof UserError) return { row, patient: null, error: error.message };
      throw error;
    }
  });

  const numbers = [...new Set(checked.flatMap((c) => (c.patient?.id_number ? [c.patient.id_number] : [])))];
  const existing = new Set<string>();
  if (numbers.length) {
    const found = await query<{ id_type: string | null; id_number: string | null }>(
      "select id_type, id_number from patients where clinic_id=$1 and id_number = any($2)",
      [user.clinicId, numbers],
    );
    for (const f of found) if (f.id_number) existing.add(docKey(f.id_type, f.id_number));
  }

  const seen = new Set<string>();
  const items: ImportItem[] = [];
  const toInsert: ImportRow[] = [];
  const counts: ImportCounts = { nuevo: 0, existe: 0, error: 0 };
  for (const { row, patient, error } of checked) {
    const fallbackName = (row.input.full_name ?? "").trim().slice(0, 120);
    if (!patient) {
      counts.error++;
      items.push({ line: row.line, status: "error", message: error ?? "", name: fallbackName });
      continue;
    }
    const key = patient.id_number ? docKey(patient.id_type, patient.id_number) : null;
    if (key && existing.has(key)) {
      counts.existe++;
      items.push({ line: row.line, status: "existe", message: "Ya existe un paciente con ese documento.", name: patient.full_name });
      continue;
    }
    if (key && seen.has(key)) {
      counts.existe++;
      items.push({ line: row.line, status: "existe", message: "Ese documento aparece antes en el mismo archivo.", name: patient.full_name });
      continue;
    }
    if (key) seen.add(key);
    counts.nuevo++;
    items.push({ line: row.line, status: "nuevo", message: "", name: patient.full_name });
    toInsert.push(row);
  }
  return { items, counts, toInsert };
}

export async function previewImport(user: User, rows: ImportRow[]): Promise<{ items: ImportItem[]; counts: ImportCounts }> {
  requireAdmin(user);
  if (rows.length > MAX_IMPORT_ROWS) throw new UserError(`El máximo es ${MAX_IMPORT_ROWS} pacientes por archivo.`);
  const { items, counts } = await analyze(sql, user, rows);
  return { items, counts };
}

export async function commitImport(user: User, rows: ImportRow[]): Promise<{ items: ImportItem[]; counts: ImportCounts }> {
  requireAdmin(user);
  if (rows.length > MAX_IMPORT_ROWS) throw new UserError(`El máximo es ${MAX_IMPORT_ROWS} pacientes por archivo.`);
  return transaction(async (query) => {
    const { items, counts, toInsert } = await analyze(query, user, rows);
    for (const row of toInsert) {
      // La casilla de WhatsApp nunca se importa: queda sin preguntar.
      await insertPatient(query, user, { ...row.input, whatsapp_opt_in: undefined }, false);
    }
    await audit(query, user, "importar_pacientes", "patient", "", String(counts.nuevo));
    return { items, counts };
  });
}

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const XLS = "application/vnd.ms-excel";

/**
 * Excel sin macros para guardar en la historia, reconocido por su contenido y nunca por el nombre. No se lee ningún
 * dato de sus hojas. Devuelve el tipo, o null si es otra cosa, trae macros o no se puede comprobar.
 */
export function detectExcel(bytes: Uint8Array): string | null {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buf.length < 8) return null;
  if (buf.readUInt32BE(0) === 0xd0cf11e0 && buf.readUInt32BE(4) === 0xa1b11ae1) {
    // .xls: su directorio interno (entradas de 128 bytes) tiene el libro, y ningún proyecto de macros.
    let libro = false;
    for (let p = 512; p + 128 <= buf.length; p += 128) {
      const largo = buf.readUInt16LE(p + 64);
      if (largo < 2 || largo > 64 || largo % 2) continue;
      const nombre = buf.toString("utf16le", p, p + largo - 2);
      const tipo = buf[p + 66]; // 1 carpeta, 2 contenido
      if ((tipo === 1 && /VBA/i.test(nombre)) || (tipo === 2 && (nombre === "WordDocument" || nombre === "PowerPoint Document"))) return null;
      if (tipo === 2 && (nombre === "Workbook" || nombre === "Book")) libro = true;
    }
    return libro ? XLS : null;
  }
  if (buf.readUInt32LE(0) !== 0x04034b50) return null;
  try {
    const partes = readCentralDirectory(buf);
    const tipos = partes.find((e) => e.name === "[Content_Types].xml");
    if (!tipos || !partes.some((e) => e.name === "xl/workbook.xml") || partes.some((e) => /vbaProject|macrosheets/i.test(e.name))) return null;
    const xml = readEntry(buf, tipos).toString("utf8");
    return xml.includes("spreadsheetml.sheet.main+xml") && !/macroEnabled|vbaProject/i.test(xml) ? XLSX : null;
  } catch (error) {
    if (error instanceof UserError) return null;
    throw error;
  }
}
