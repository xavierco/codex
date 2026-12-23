import { randomBytes, randomInt } from "node:crypto";
import { audit, newId, requireDentist, sha256, User, UserError } from "./core";
import { Query, sql, transaction } from "./db";
import { hashPassword, MIN_PASSWORD, verifyPassword } from "./password";

export { hashPassword, verifyPassword };

export const SESSION_DAYS = 7;
export const REMEMBER_DAYS = 30;

export type NewUser = { fullName: string; username: string; password: string };

export async function insertUser(query: Query, clinicId: string, role: User["role"], input: NewUser): Promise<string> {
  const fullName = input.fullName.trim().slice(0, 120);
  const username = input.username.trim().toLowerCase();
  if (fullName.length < 3) throw new UserError("Escriba el nombre completo.");
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) throw new UserError("El usuario debe tener de 3 a 30 letras o números, sin espacios.");
  assertPassword(input.password);
  const taken = await query("select 1 from users where username=$1", [username]);
  if (taken.length) throw new UserError("Ese usuario ya existe.");
  const id = newId("usr");
  await query("insert into users (id, clinic_id, full_name, username, password_hash, role) values ($1,$2,$3,$4,$5,$6)", [
    id, clinicId, fullName, username, await hashPassword(input.password), role,
  ]);
  return id;
}

function assertPassword(password: string) {
  if (password.length < MIN_PASSWORD) throw new UserError(`La contraseña debe tener al menos ${MIN_PASSWORD} caracteres.`);
}

export async function hasUsers(): Promise<boolean> {
  return (await sql("select 1 from users limit 1")).length > 0;
}

/** Primer arranque: crea el consultorio y la cuenta del odontólogo. Solo funciona con la base vacía. */
export function setupClinic(clinicName: string, rif: string, owner: NewUser) {
  const name = clinicName.trim().slice(0, 120);
  if (name.length < 3) throw new UserError("Escriba el nombre del consultorio.");
  return transaction(async (query) => {
    await query("select pg_advisory_xact_lock(1)");
    if ((await query("select 1 from users limit 1")).length) throw new UserError("El consultorio ya está configurado.");
    const clinicId = newId("cli");
    await query("insert into clinics (id, name, rif) values ($1,$2,$3)", [clinicId, name, rif.trim().toUpperCase() || null]);
    return insertUser(query, clinicId, "odontologo", owner);
  });
}

export function addAssistant(user: User, input: NewUser) {
  requireDentist(user);
  return transaction(async (query) => {
    const id = await insertUser(query, user.clinicId, "asistente", input);
    await audit(query, user, "usuario_creado", "user", id);
  });
}

export function deactivateUser(user: User, id: string) {
  requireDentist(user);
  return transaction(async (query) => {
    const rows = await query("update users set active=false where id=$1 and clinic_id=$2 and role='asistente' returning id", [id, user.clinicId]);
    if (!rows.length) throw new UserError("Usuario no encontrado.");
    await query("delete from sessions where user_id=$1", [id]);
    await query("delete from webauthn_credentials where user_id=$1", [id]);
    await audit(query, user, "usuario_desactivado", "user", id);
  });
}

export async function listUsers(user: User) {
  return sql<{ id: string; full_name: string; username: string; role: string; active: boolean }>(
    "select id, full_name, username, role, active from users where clinic_id=$1 order by created_at",
    [user.clinicId],
  );
}

const failures = new Map<string, { count: number; since: number }>();
const WINDOW_MS = 15 * 60_000;
// Para que un usuario inexistente tarde lo mismo que una contraseña errada.
const DUMMY_HASH = `00000000000000000000000000000000:${"0".repeat(128)}`;

/** Cinco fallos seguidos bloquean esa clave por 15 minutos. */
async function limited<T>(key: string, failureMessage: string, attempt: () => Promise<T | null>): Promise<T> {
  const entry = failures.get(key);
  if (entry && Date.now() - entry.since < WINDOW_MS && entry.count >= 5) {
    throw new UserError("Demasiados intentos. Espere 15 minutos.");
  }
  const result = await attempt();
  if (result === null) {
    const fresh = !entry || Date.now() - entry.since >= WINDOW_MS;
    failures.set(key, fresh ? { count: 1, since: Date.now() } : { ...entry, count: entry.count + 1 });
    throw new UserError(failureMessage);
  }
  failures.delete(key);
  return result;
}

export async function login(username: string, password: string, days: number = SESSION_DAYS): Promise<string> {
  const name = username.trim().toLowerCase();
  const userId = await limited(`ingreso:${name}`, "Usuario o contraseña incorrectos.", async () => {
    const rows = await sql<{ id: string; password_hash: string }>("select id, password_hash from users where username=$1 and active", [name]);
    const ok = await verifyPassword(password, rows[0]?.password_hash ?? DUMMY_HASH);
    return rows.length && ok ? rows[0].id : null;
  });
  return createSession(userId, days);
}

export async function createSession(userId: string, days: number = SESSION_DAYS): Promise<string> {
  if (!(Number.isInteger(days) && days > 0 && days <= 90)) throw new Error(`Duración de sesión inválida: ${days}`);
  const token = randomBytes(32).toString("base64url");
  await sql("delete from sessions where expires_at < now()");
  await sql("insert into sessions (token_hash, user_id, expires_at) values ($1,$2, now() + make_interval(days => $3))", [sha256(token), userId, days]);
  return token;
}

export async function userBySession(token: string): Promise<User | null> {
  const rows = await sql<User>(
    `select u.id, u.clinic_id as "clinicId", u.full_name as "fullName", u.role, c.name as "clinicName"
     from sessions s join users u on u.id=s.user_id join clinics c on c.id=u.clinic_id
     where s.token_hash=$1 and s.expires_at > now() and u.active`,
    [sha256(token)],
  );
  return rows[0] ?? null;
}

export async function destroySession(token: string) {
  await sql("delete from sessions where token_hash=$1", [sha256(token)]);
}

/** Las acciones delicadas piden la contraseña otra vez, aunque haya sesión abierta. */
export async function confirmPassword(user: User, password: string) {
  await limited(`confirmar:${user.id}`, "La contraseña actual no es correcta.", async () => {
    const rows = await sql<{ password_hash: string }>("select password_hash from users where id=$1", [user.id]);
    return (await verifyPassword(password, rows[0]?.password_hash ?? DUMMY_HASH)) ? true : null;
  });
}

/** Cambia la contraseña propia y cierra las sesiones de los demás equipos. */
export async function changePassword(user: User, current: string, next: string, keepToken: string) {
  assertPassword(next);
  await confirmPassword(user, current);
  const hash = await hashPassword(next);
  await transaction(async (query) => {
    await query("update users set password_hash=$2 where id=$1", [user.id, hash]);
    await query("delete from sessions where user_id=$1 and token_hash<>$2", [user.id, sha256(keepToken)]);
    await query("delete from webauthn_credentials where user_id=$1", [user.id]);
    await audit(query, user, "contraseña_cambiada", "user", user.id);
  });
}

export async function setAssistantPassword(user: User, assistantId: string, next: string) {
  requireDentist(user);
  assertPassword(next);
  const hash = await hashPassword(next);
  const username = await transaction(async (query) => {
    const rows = await query<{ username: string }>(
      "update users set password_hash=$3 where id=$1 and clinic_id=$2 and role='asistente' and active returning username",
      [assistantId, user.clinicId, hash],
    );
    if (!rows.length) throw new UserError("Usuario no encontrado.");
    await query("delete from sessions where user_id=$1", [assistantId]);
    await query("delete from webauthn_credentials where user_id=$1", [assistantId]);
    await audit(query, user, "contraseña_restablecida", "user", assistantId);
    return rows[0].username;
  });
  failures.delete(`ingreso:${username}`);
}

// Sin 0/O ni 1/I/L, para copiarlo a mano sin confundirse.
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const normalizeCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

export async function hasRecoveryCode(user: User): Promise<boolean> {
  return (await sql("select 1 from users where id=$1 and recovery_hash is not null", [user.id])).length > 0;
}

/** Devuelve el código una sola vez: en la base queda solo su huella. El anterior deja de servir. */
export async function createRecoveryCode(user: User, password: string): Promise<string> {
  requireDentist(user);
  await confirmPassword(user, password);
  const code = Array.from({ length: 4 }, () => Array.from({ length: 5 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("")).join("-");
  await transaction(async (query) => {
    await query("update users set recovery_hash=$2 where id=$1", [user.id, sha256(normalizeCode(code))]);
    await audit(query, user, "codigo_recuperacion_generado", "user", user.id);
  });
  return code;
}

/** El código sirve una vez. Cierra todas las sesiones y abre una nueva. */
export async function recoverAccount(username: string, code: string, next: string): Promise<string> {
  assertPassword(next);
  const name = username.trim().toLowerCase();
  const hash = await hashPassword(next);
  const userId = await limited(`recuperar:${name}`, "El usuario o el código no son correctos.", () =>
    transaction(async (query) => {
      const rows = await query<{ id: string; clinic_id: string }>(
        `update users set password_hash=$3, recovery_hash=null
         where username=$1 and recovery_hash=$2 and active and role='odontologo' returning id, clinic_id`,
        [name, sha256(normalizeCode(code)), hash],
      );
      if (!rows.length) return null;
      await query("delete from sessions where user_id=$1", [rows[0].id]);
      await query("delete from webauthn_credentials where user_id=$1", [rows[0].id]);
      await audit(query, { id: rows[0].id, clinicId: rows[0].clinic_id } as User, "cuenta_recuperada", "user", rows[0].id);
      return rows[0].id;
    }),
  );
  failures.delete(`ingreso:${name}`);
  return createSession(userId);
}
