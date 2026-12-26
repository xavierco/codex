import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { deriveKey, inspectBackup, newSalt, writeBackup } from "./backup-format";
import { audit, User, UserError } from "./core";
import { anotarFalla, codigoDe } from "./fallas";
import { requireAdmin } from "./permisos";
import { sql, transaction } from "./db";

export const KEEP_DAYS = 30;
const HOUR = 3_600_000;
const FILE_PATTERN = /^respaldo-(\d{4}-\d{2}-\d{2})_\d{2}-\d{2}-\d{2}\.odb$/;

type Config = {
  clinic_id: string;
  folder: string;
  salt_hex: string;
  key_hex: string;
  last_success_at: Date | null;
  last_file: string | null;
  last_bytes: string | null;
  last_error: string | null;
  audit_mark: string;
};

export type BackupStatus = {
  folder: string;
  lastSuccessAt: Date | null;
  lastFile: string | null;
  lastBytes: number;
  lastError: string | null;
  sameDisk: boolean;
};

/** Hora de Venezuela (UTC-4) en el nombre, para que se ordene sola. */
export function backupName(now: Date): string {
  return `respaldo-${new Date(now.getTime() - 4 * HOUR).toISOString().slice(0, 19).replace("T", "_").replaceAll(":", "-")}.odb`;
}

/** Se conserva el último de cada día, de los últimos KEEP_DAYS días con respaldo. Lo ajeno no se toca. */
export function filesToDelete(names: string[]): string[] {
  const days = new Set<string>();
  const remove: string[] = [];
  for (const name of names.filter((n) => FILE_PATTERN.test(n)).sort().reverse()) {
    const day = FILE_PATTERN.exec(name)![1];
    if (days.has(day) || days.size >= KEEP_DAYS) remove.push(name);
    else days.add(day);
  }
  return remove;
}

/** Cada 2 horas si hubo cambios; una vez al día aunque no. */
export function isDue(lastSuccessAt: Date | null, changed: boolean, now: Date): boolean {
  if (!lastSuccessAt) return true;
  const age = now.getTime() - new Date(lastSuccessAt).getTime();
  return age >= 24 * HOUR || (changed && age >= 2 * HOUR);
}

export function backupWarning(status: BackupStatus | null, now: Date): string | null {
  if (!status) return "Sus datos no tienen respaldo: si se daña la computadora, se pierden.";
  if (status.lastError) return `El último respaldo falló. ${status.lastError}`;
  if (!status.lastSuccessAt || now.getTime() - new Date(status.lastSuccessAt).getTime() > 48 * HOUR) {
    return "Hace más de dos días que no se hace un respaldo.";
  }
  return null;
}

const dataFolder = () => {
  const dir = process.env.DATA_DIR || "data/pg";
  return process.env.DATABASE_URL || dir === "memory" ? null : path.resolve(/*turbopackIgnore: true*/ process.cwd(), dir);
};

async function configOf(clinicId: string): Promise<Config | null> {
  return (await sql<Config>("select * from backup_config where clinic_id=$1", [clinicId]))[0] ?? null;
}

export async function backupStatus(user: User): Promise<BackupStatus | null> {
  requireAdmin(user);
  const config = await configOf(user.clinicId);
  if (!config) return null;
  const data = dataFolder();
  return {
    folder: config.folder,
    lastSuccessAt: config.last_success_at,
    lastFile: config.last_file,
    lastBytes: Number(config.last_bytes ?? 0),
    lastError: config.last_error,
    // Solo en Windows la letra de unidad dice si es otro disco.
    sameDisk: process.platform === "win32" && !!data && path.parse(data).root.toLowerCase() === path.parse(config.folder).root.toLowerCase(),
  };
}

export async function saveBackupConfig(user: User, input: { folder: string; password: string; password2: string }) {
  requireAdmin(user);
  const raw = input.folder.trim().replace(/^"(.*)"$/, "$1");
  if (!raw || !path.isAbsolute(raw)) throw new UserError("Escriba la ruta completa de la carpeta. Ejemplo: E:\\Respaldos");
  const folder = path.resolve(/*turbopackIgnore: true*/ raw);
  const data = dataFolder();
  if (data && !path.relative(data, folder).startsWith("..") && !path.isAbsolute(path.relative(data, folder))) {
    throw new UserError("La carpeta del respaldo no puede estar dentro de la carpeta de datos.");
  }
  const current = await configOf(user.clinicId);
  let secret = current ? { salt_hex: current.salt_hex, key_hex: current.key_hex } : null;
  if (input.password || !secret) {
    if (input.password.length < 8) throw new UserError("La contraseña del respaldo debe tener al menos 8 caracteres.");
    if (input.password !== input.password2) throw new UserError("Las contraseñas no coinciden.");
    const salt = newSalt();
    secret = { salt_hex: salt.toString("hex"), key_hex: (await deriveKey(input.password, salt)).toString("hex") };
  }
  try {
    await mkdir(folder, { recursive: true });
    const probe = path.join(/*turbopackIgnore: true*/ folder, `.prueba-${process.pid}`);
    await writeFile(probe, "ok");
    await rm(probe);
  } catch {
    throw new UserError("No se puede escribir en esa carpeta. Revise la ruta y que el disco esté conectado.");
  }
  await transaction(async (query) => {
    await query(
      `insert into backup_config (clinic_id, folder, salt_hex, key_hex) values ($1,$2,$3,$4)
       on conflict (clinic_id) do update set folder=$2, salt_hex=$3, key_hex=$4, last_error=null, last_success_at=null`,
      [user.clinicId, folder, secret.salt_hex, secret.key_hex],
    );
    await audit(query, user, "respaldo_configurado", "clinic", user.clinicId, folder);
  });
}

const running = globalThis as unknown as { __odontoBackup?: Promise<void>; __odontoBackupTimer?: boolean };

async function perform(clinicId: string, now: Date) {
  const config = await configOf(clinicId);
  if (!config) throw new UserError("Primero configure la carpeta y la contraseña del respaldo.");
  const name = backupName(now);
  const file = path.join(/*turbopackIgnore: true*/ config.folder, name);
  const key = Buffer.from(config.key_hex, "hex");
  try {
    await mkdir(config.folder, { recursive: true });
    let mark = "0";
    const written = await transaction(async (query) => {
      await query("set transaction isolation level repeatable read");
      mark = (await query<{ mark: string }>("select coalesce(max(seq),0)::text as mark from audit_log"))[0].mark;
      return writeBackup(query, file, key, Buffer.from(config.salt_hex, "hex"));
    });
    // Se vuelve a leer entero: un respaldo que no se puede abrir no cuenta.
    const read = await inspectBackup(file, key);
    if (Object.entries(written).some(([table, count]) => read.counts[table] !== count)) throw new Error("La copia no coincide");
    await sql(
      "update backup_config set last_success_at=$2, last_file=$3, last_bytes=$4, last_error=null, audit_mark=$5 where clinic_id=$1",
      [clinicId, now.toISOString(), name, (await stat(file)).size, mark],
    );
  } catch (error) {
    console.error("Respaldo fallido:", error);
    void anotarFalla({ tipo: "respaldo", codigo: codigoDe(error), clinicId });
    const code = (error as NodeJS.ErrnoException).code;
    const message = `No se pudo guardar en ${config.folder}${code ? ` (${code})` : ""}. Revise que el disco esté conectado y tenga espacio.`;
    await sql("update backup_config set last_error=$2 where clinic_id=$1", [clinicId, message]);
    throw new UserError(message);
  }
  try {
    for (const old of filesToDelete(await readdir(config.folder))) await rm(path.join(/*turbopackIgnore: true*/ config.folder, old));
  } catch (error) {
    console.error("No se pudieron borrar respaldos antiguos:", error);
    void anotarFalla({ tipo: "respaldo", codigo: codigoDe(error), clinicId });
  }
}

/** Uno a la vez: el botón y el reloj no se pisan. */
export async function runBackup(clinicId: string, now: Date = new Date()): Promise<void> {
  while (running.__odontoBackup) await running.__odontoBackup.catch(() => {});
  running.__odontoBackup = perform(clinicId, now);
  try {
    await running.__odontoBackup;
  } finally {
    running.__odontoBackup = undefined;
  }
}

export function backupNow(user: User) {
  requireAdmin(user);
  return runBackup(user.clinicId);
}

export async function runDueBackups(now: Date = new Date()) {
  const rows = await sql<{ clinic_id: string; last_success_at: Date | null; changed: boolean }>(
    `select c.clinic_id, c.last_success_at, coalesce((select max(seq) from audit_log), 0) > c.audit_mark as changed from backup_config c`,
  );
  for (const row of rows) {
    if (isDue(row.last_success_at, row.changed, now)) await runBackup(row.clinic_id, now).catch(() => {});
  }
}

export function startBackupScheduler() {
  if (running.__odontoBackupTimer) return;
  running.__odontoBackupTimer = true;
  const tick = () => void runDueBackups().catch((error) => {
    console.error("Revisión de respaldo fallida:", error);
    void anotarFalla({ tipo: "respaldo", codigo: codigoDe(error) });
  });
  setTimeout(tick, 20_000).unref();
  setInterval(tick, 10 * 60_000).unref();
}
