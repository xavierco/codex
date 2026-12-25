// Último recurso si se olvidó la contraseña y no hay código. Se corre en la computadora del consultorio,
// con la aplicación APAGADA:  node scripts/reset-password.mjs <usuario>
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { runMigrations } from "../src/lib/migrate.ts";
import { hashPassword, MIN_PASSWORD } from "../src/lib/password.ts";
import { askHidden } from "./ask.mjs";

const username = (process.argv[2] ?? "").trim().toLowerCase();
process.chdir(path.resolve(import.meta.dirname, ".."));

function appIsRunning(lock) {
  if (!existsSync(lock)) return false;
  try {
    process.kill(Number(readFileSync(lock, "utf8")), 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

async function openDatabase() {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { default: pg } = await import("pg");
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    return {
      query: async (text, params = []) => (await client.query(text, params)).rows,
      exec: async (text) => void (await client.query(text)),
      close: () => client.end(),
    };
  }
  const dir = path.resolve(process.env.DATA_DIR || "data/pg");
  if (!existsSync(dir)) throw new Error(`No hay datos en ${dir}.`);
  if (appIsRunning(`${dir}.pid`)) {
    throw new Error(`La aplicación está encendida. Apáguela y vuelva a intentar.\n(Si seguro está apagada, borre el archivo ${dir}.pid)`);
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const lite = await PGlite.create(dir);
  return {
    query: async (text, params = []) => (await lite.query(text, params)).rows,
    exec: async (text) => void (await lite.exec(text)),
    close: () => lite.close(),
  };
}

async function newPassword() {
  if (process.env.NEW_PASSWORD) return process.env.NEW_PASSWORD;
  const first = await askHidden(`Contraseña nueva (mínimo ${MIN_PASSWORD}): `);
  if (first !== (await askHidden("Repítala: "))) throw new Error("Las contraseñas no coinciden.");
  return first;
}

let db;
try {
  db = await openDatabase();
  await runMigrations(db.exec, db.query, path.resolve("migrations"));
  const [user] = await db.query("select id, clinic_id, full_name from users where username=$1", [username]);
  if (!user) {
    const all = await db.query("select username, role from users where active order by created_at");
    throw new Error(`Uso: node scripts/reset-password.mjs <usuario>\nUsuarios: ${all.map((u) => `${u.username} (${u.role})`).join(", ")}`);
  }
  const password = await newPassword();
  if (password.length < MIN_PASSWORD) throw new Error(`La contraseña debe tener al menos ${MIN_PASSWORD} caracteres.`);
  await db.query("update users set password_hash=$2, invite_email=null, invite_expires_at=null, invite_sent_at=null where id=$1", [user.id, await hashPassword(password)]);
  await db.query("delete from sessions where user_id=$1", [user.id]);
  await db.query("insert into audit_log (clinic_id, user_id, action, entity, entity_id) values ($1,$2,'contraseña_restablecida_consola','user',$2)", [
    user.clinic_id,
    user.id,
  ]);
  console.log(`Listo: ${user.full_name} ya puede entrar con la contraseña nueva.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await db?.close();
}
