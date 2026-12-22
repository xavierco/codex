// Recupera los datos desde un respaldo. Con la aplicación APAGADA:
//   node scripts/restore.mjs "E:\Respaldos\respaldo-....odb"
//   node scripts/restore.mjs "E:\Respaldos\respaldo-....odb" --revisar   (solo comprueba, no escribe)
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { deriveKey, inspectBackup, readSalt, restoreBackup } from "../src/lib/backup-format.ts";
import { migrationNames, runMigrations } from "../src/lib/migrate.ts";
import { askHidden } from "./ask.mjs";

const args = process.argv.slice(2);
const checkOnly = args.includes("--revisar");
const given = args.find((a) => !a.startsWith("--"));
if (!given) {
  console.error('Uso: node scripts/restore.mjs "ruta del respaldo.odb" [--revisar]');
  process.exit(1);
}
const file = path.resolve(given);
process.chdir(path.resolve(import.meta.dirname, ".."));

function describe(summary) {
  const { patients, visits, appointments, attachments, consents } = summary.counts;
  console.log(`Respaldo del ${new Date(summary.createdAt).toLocaleString("es-VE", { timeZone: "America/Caracas" })}`);
  console.log(`  ${patients} pacientes, ${visits} evoluciones, ${appointments} citas, ${attachments} archivos, ${consents} consentimientos`);
}

async function openDatabase() {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { default: pg } = await import("pg");
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const query = async (text, params = []) => (await client.query(text, params)).rows;
    return {
      query,
      exec: async (text) => void (await client.query(text)),
      transaction: async (fn) => {
        await client.query("begin");
        try {
          const result = await fn(query);
          await client.query("commit");
          return result;
        } catch (error) {
          await client.query("rollback");
          throw error;
        }
      },
      close: () => client.end(),
      discard: () => {},
      where: "el servidor PostgreSQL",
    };
  }
  const dir = path.resolve(process.env.DATA_DIR || "data/pg");
  if (existsSync(dir) && readdirSync(dir).length) {
    throw new Error(`Ya hay datos en ${dir}.\nCambie el nombre de esa carpeta (no la borre) y vuelva a intentar.`);
  }
  mkdirSync(dir, { recursive: true });
  const { PGlite } = await import("@electric-sql/pglite");
  const lite = await PGlite.create(dir);
  return {
    query: async (text, params = []) => (await lite.query(text, params)).rows,
    exec: async (text) => void (await lite.exec(text)),
    transaction: (fn) => lite.transaction((tx) => fn(async (text, params = []) => (await tx.query(text, params)).rows)),
    close: () => lite.close(),
    // La carpeta la creó este intento: si falla no debe quedar a medias.
    discard: () => rmSync(dir, { recursive: true, force: true }),
    where: dir,
  };
}

try {
  const key = await deriveKey(process.env.BACKUP_PASSWORD || (await askHidden("Contraseña del respaldo: ")), await readSalt(file));
  // Primero se lee completo: con contraseña mala o archivo dañado no se toca nada.
  const summary = await inspectBackup(file, key);
  describe(summary);
  if (checkOnly) {
    console.log("El respaldo está completo y se puede restaurar. No se escribió nada.");
  } else {
    const db = await openDatabase();
    try {
      await runMigrations(db.exec, db.query, path.resolve("migrations"));
      await db.transaction((query) => restoreBackup(query, file, key, migrationNames(path.resolve("migrations"))));
      await db.close();
    } catch (error) {
      await db.close();
      db.discard();
      throw error;
    }
    console.log(`Listo: datos restaurados en ${db.where}. Ya puede iniciar la aplicación.`);
  }
} catch (error) {
  console.error(error.code === "ENOENT" ? `No existe el archivo ${file}` : error.message);
  process.exitCode = 1;
}
