// Formato del respaldo: "ODBK1" + sal + iv + AES-256-GCM(gzip(líneas JSON)) + etiqueta.
// Es una copia lógica: se puede restaurar en la base local o en un servidor PostgreSQL.
// Sin imports relativos en tiempo de ejecución: también lo usa scripts/restore.mjs directamente con Node.
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { appendFile, open, rename, rm, writeFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { StringDecoder } from "node:string_decoder";
import { createGunzip, createGzip } from "node:zlib";
import type { Query } from "./db";

const MAGIC = Buffer.from("ODBK1");
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = MAGIC.length + SALT_BYTES + IV_BYTES;

/** En orden de restauración: primero lo que otras tablas referencian. */
export const TABLES: { name: string; order: string; batch: number }[] = [
  { name: "clinics", order: "created_at, id", batch: 100 },
  { name: "users", order: "created_at, id", batch: 100 },
  { name: "name_history", order: "seq", batch: 200 },
  { name: "patients", order: "created_at, id", batch: 500 },
  { name: "doctors", order: "created_at, id", batch: 200 },
  { name: "clinic_branches", order: "created_at, id", batch: 200 },
  { name: "appointments", order: "created_at, id", batch: 500 },
  { name: "referrals", order: "created_at, id", batch: 500 },
  { name: "reminders", order: "sent_at, id", batch: 500 },
  { name: "follow_ups", order: "sent_at, id", batch: 500 },
  { name: "missed_calls", order: "created_at, id", batch: 500 },
  { name: "wa_optout", order: "created_at, phone", batch: 500 },
  { name: "visits", order: "seq", batch: 200 },
  { name: "visit_addenda", order: "seq", batch: 200 },
  { name: "tooth_records", order: "seq", batch: 500 },
  { name: "perio_exams", order: "seq", batch: 100 },
  { name: "perio_addenda", order: "seq", batch: 200 },
  { name: "attachments", order: "created_at, id", batch: 1 },
  { name: "paper_voids", order: "voided_at, doc_id", batch: 200 },
  { name: "consents", order: "signed_at, id", batch: 50 },
  { name: "fx_rates", order: "clinic_id, rate_date", batch: 500 },
  { name: "services", order: "created_at, id", batch: 200 },
  { name: "budgets", order: "created_at, id", batch: 500 },
  { name: "budget_stages", order: "created_at, id", batch: 500 },
  { name: "budget_items", order: "created_at, id", batch: 500 },
  { name: "charges", order: "created_at, id", batch: 500 },
  { name: "payments", order: "created_at, id", batch: 500 },
  { name: "invoices", order: "seq", batch: 500 },
  { name: "expenses", order: "created_at, id", batch: 1 },
  { name: "voids", order: "created_at, id", batch: 500 },
  { name: "cash_closings", order: "created_at, id", batch: 200 },
  { name: "payment_verifications", order: "verified_at, payment_id", batch: 500 },
  { name: "fiscal_adapter_config", order: "clinic_id", batch: 10 },
  { name: "clinic_documents", order: "created_at, id", batch: 1 },
  { name: "obligations", order: "created_at, id", batch: 200 },
  { name: "obligation_completions", order: "done_at, id", batch: 500 },
  { name: "audit_log", order: "seq", batch: 500 },
  { name: "backup_config", order: "clinic_id", batch: 10 },
];
/** No se respaldan: las sesiones abiertas no deben revivir, las migraciones se vuelven a aplicar y una cola de WhatsApp restaurada reenviaría mensajes. El registro de fallas y el latido son de la instalación, no del consultorio. */
export const SKIPPED_TABLES = ["sessions", "schema_migrations", "webauthn_credentials", "webauthn_challenges", "wa_outbound", "wa_inbound", "wa_sessions", "wa_dispatch_log", "wa_reschedule_offers", "wa_booking_sessions", "wa_waitlist", "wa_ai_messages", "wa_ai_usage", "wa_polls", "money_ops", "support_chats", "support_messages", "support_tickets", "support_avisos", "support_numeros", "clinic_logos", "public_help_uses", "public_help_secret", "email_codes", "email_hits", "fallas", "latido"];
const SERIAL_TABLES = ["name_history", "visits", "visit_addenda", "tooth_records", "perio_exams", "perio_addenda", "invoices", "audit_log"];

export class BackupError extends Error {}

export type Summary = { createdAt: string; migrations: string[]; counts: Record<string, number> };

export function newSalt(): Buffer {
  return randomBytes(SALT_BYTES);
}

export function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize("NFC"), salt, 32, { N: 1 << 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  );
}

async function* dumpLines(query: Query, counts: Record<string, number>) {
  const migrations = (await query<{ name: string }>("select name from schema_migrations order by name")).map((r) => r.name);
  yield `${JSON.stringify({ format: 1, createdAt: new Date().toISOString(), migrations })}\n`;
  for (const table of TABLES) {
    counts[table.name] = 0;
    for (let offset = 0; ; offset += table.batch) {
      const rows = await query<{ row: string }>(
        `select to_jsonb(t)::text as row from ${table.name} t order by ${table.order} limit ${table.batch} offset ${offset}`,
      );
      for (const { row } of rows) yield `{"t":"${table.name}","r":${row}}\n`;
      counts[table.name] += rows.length;
      if (rows.length < table.batch) break;
    }
  }
  yield `${JSON.stringify({ end: counts })}\n`;
}

/** Escribe primero un archivo temporal: nunca queda un respaldo a medias con nombre de bueno. */
export async function writeBackup(query: Query, file: string, key: Buffer, salt: Buffer): Promise<Record<string, number>> {
  const iv = randomBytes(IV_BYTES);
  const header = Buffer.concat([MAGIC, salt, iv]);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(header);
  const counts: Record<string, number> = {};
  const temporary = `${file}.tmp`;
  try {
    await writeFile(temporary, header);
    await pipeline(Readable.from(dumpLines(query, counts)), createGzip(), cipher, createWriteStream(temporary, { flags: "a" }));
    await appendFile(temporary, cipher.getAuthTag());
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  return counts;
}

async function readEnds(file: string) {
  const handle = await open(file, "r");
  try {
    const { size } = await handle.stat();
    const header = Buffer.alloc(HEADER_BYTES);
    const tag = Buffer.alloc(TAG_BYTES);
    if (size <= HEADER_BYTES + TAG_BYTES) throw new BackupError("El archivo no es un respaldo de esta aplicación.");
    await handle.read(header, 0, HEADER_BYTES, 0);
    await handle.read(tag, 0, TAG_BYTES, size - TAG_BYTES);
    if (!header.subarray(0, MAGIC.length).equals(MAGIC)) throw new BackupError("El archivo no es un respaldo de esta aplicación.");
    return { size, header, tag };
  } finally {
    await handle.close();
  }
}

export async function readSalt(file: string): Promise<Buffer> {
  return (await readEnds(file)).header.subarray(MAGIC.length, MAGIC.length + SALT_BYTES);
}

async function eachLine(file: string, key: Buffer, onLine: (line: string) => Promise<void>) {
  const { size, header, tag } = await readEnds(file);
  const decipher = createDecipheriv("aes-256-gcm", key, header.subarray(MAGIC.length + SALT_BYTES));
  decipher.setAAD(header);
  decipher.setAuthTag(tag);
  let failure: unknown;
  try {
    await pipeline(
      createReadStream(file, { start: HEADER_BYTES, end: size - TAG_BYTES - 1 }),
      decipher,
      createGunzip(),
      async (source: AsyncIterable<Buffer>) => {
        const decoder = new StringDecoder("utf8");
        let pending: string[] = [];
        for await (const chunk of source) {
          const pieces = decoder.write(chunk).split("\n");
          if (pieces.length === 1) {
            pending.push(pieces[0]);
            continue;
          }
          pieces[0] = pending.join("") + pieces[0];
          pending = [pieces.pop()!];
          for (const line of pieces) {
            try {
              await onLine(line);
            } catch (error) {
              failure = error;
              throw error;
            }
          }
        }
      },
    );
  } catch (error) {
    if (failure) throw failure;
    throw new BackupError("Contraseña incorrecta o respaldo dañado.", { cause: error });
  }
}

type Line = { format?: number; createdAt?: string; migrations?: string[]; t?: string; r?: Record<string, unknown>; end?: Record<string, number> };

async function walk(file: string, key: Buffer, onRow: (table: string, row: Record<string, unknown>) => Promise<void>, onStart?: (s: Summary) => void) {
  const summary: Summary = { createdAt: "", migrations: [], counts: Object.fromEntries(TABLES.map((t) => [t.name, 0])) };
  let ended = false;
  await eachLine(file, key, async (text) => {
    const line = JSON.parse(text) as Line;
    if (line.format !== undefined) {
      if (line.format !== 1) throw new BackupError("Formato de respaldo desconocido.");
      summary.createdAt = line.createdAt!;
      summary.migrations = line.migrations!;
      onStart?.(summary);
    } else if (line.t) {
      if (!(line.t in summary.counts)) throw new BackupError(`El respaldo trae una tabla desconocida: ${line.t}.`);
      await onRow(line.t, line.r!);
      summary.counts[line.t]++;
    } else if (line.end) {
      ended = Object.entries(line.end).every(([table, count]) => summary.counts[table] === count);
    }
  });
  if (!ended) throw new BackupError("El respaldo está incompleto.");
  return summary;
}

/** Lee el archivo completo sin tocar ninguna base: sirve para comprobar que sirve. */
export function inspectBackup(file: string, key: Buffer): Promise<Summary> {
  return walk(file, key, async () => {});
}

/** Debe llamarse dentro de una transacción. Solo restaura sobre una base sin usuarios. */
export async function restoreBackup(query: Query, file: string, key: Buffer, knownMigrations: string[]): Promise<Summary> {
  if ((await query("select 1 from users limit 1")).length) {
    throw new BackupError("La base de destino ya tiene datos: no se restaura encima.");
  }
  const columns = new Map<string, Set<string>>();
  for (const { name } of TABLES) {
    const rows = await query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_schema = current_schema() and table_name=$1",
      [name],
    );
    columns.set(name, new Set(rows.map((r) => r.column_name)));
  }
  const rescheduled: [string, string][] = [];
  const summary = await walk(
    file,
    key,
    async (table, row) => {
      // Se enlaza al final para no depender del orden de las citas.
      if (table === "appointments" && row.rescheduled_from) {
        rescheduled.push([row.id as string, row.rescheduled_from as string]);
        row.rescheduled_from = null;
      }
      const names = Object.keys(row);
      if (!names.every((n) => columns.get(table)!.has(n))) throw new BackupError(`Columnas desconocidas en ${table}.`);
      const list = names.map((n) => `"${n}"`).join(",");
      await query(`insert into ${table} (${list}) select ${list} from jsonb_populate_record(null::${table}, $1::jsonb)`, [JSON.stringify(row)]);
    },
    (start) => {
      if (start.migrations.some((m) => !knownMigrations.includes(m))) {
        throw new BackupError("El respaldo es de una versión más nueva de la aplicación.");
      }
    },
  );
  for (const [id, from] of rescheduled) await query("update appointments set rescheduled_from=$2 where id=$1", [id, from]);
  for (const table of SERIAL_TABLES) {
    await query(`select setval(pg_get_serial_sequence('${table}','seq'), coalesce((select max(seq) from ${table}),0) + 1, false)`);
  }
  return summary;
}
