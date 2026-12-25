import { randomBytes, randomInt } from "node:crypto";
import { ACEPTO_WHATSAPP, CORREO_MALO, correoValido, movilTitular, TELEFONO_MALO } from "./contacto";
import { audit, CamposError, newId, sha256, User, UserError } from "./core";
import { requireAdmin } from "./permisos";
import { Query, sql, transaction } from "./db";
import { hashPassword, MIN_PASSWORD, verifyPassword } from "./password";

export { hashPassword, verifyPassword };

export const SESSION_DAYS = 7;
export const REMEMBER_DAYS = 30;

export type NewUser = {
  fullName: string; username: string; password: string; phone?: string; whatsapp?: boolean;
  specialty?: string;
  /** La puso otro: quien la usa la cambia en su primer ingreso. */
  inicial?: boolean;
};

const USUARIO = /^[a-z0-9._-]{3,30}$/;
const USUARIO_MALO = "El usuario debe tener de 3 a 30 letras o números, sin espacios.";
export const CORREO_EN_USO = "Ese correo ya está en uso en otra cuenta.";

export function usuarioValido(escrito: string): string {
  const username = escrito.trim().toLowerCase();
  if (!USUARIO.test(username)) throw new UserError(USUARIO_MALO);
  return username;
}

export function revisar(campos: Record<string, string>) {
  if (Object.keys(campos).length) throw new CamposError(campos);
}

type Contacto = { email?: string; phone?: string; prefijo?: string };

/**
 * Correo y móvil que escribe un administrador. Anota en `campos` lo que esté mal. Un correo es de una sola cuenta,
 * la misma regla de la recuperación por correo: cuenta el confirmado y el de una invitación pendiente.
 */
export async function leerContacto(query: Query, input: Contacto, campos: Record<string, string>, { userId = "", movilObligatorio = true } = {}) {
  const email = (input.email ?? "").trim().toLowerCase();
  if (!correoValido(email)) campos.email = email ? CORREO_MALO : "Escriba el correo.";
  else if ((await query("select 1 from users where id<>$2 and (lower(email)=$1 or (active and lower(invite_email)=$1))", [email, userId])).length) campos.email = CORREO_EN_USO;
  const escrito = (input.phone ?? "").trim();
  const phone = escrito ? movilTitular(input.prefijo || "58", escrito) : null;
  if (escrito ? !phone : movilObligatorio) campos.phone = escrito ? TELEFONO_MALO : "Escriba el teléfono móvil.";
  return { email, phone };
}

export async function leerCuentaNueva(query: Query, input: Contacto & { username?: string }, campos: Record<string, string>) {
  const username = (input.username ?? "").trim().toLowerCase();
  if (!USUARIO.test(username)) campos.username = USUARIO_MALO;
  else if ((await query("select 1 from users where username=$1", [username])).length) campos.username = "Ese usuario ya existe.";
  return { username, ...(await leerContacto(query, input, campos)) };
}

/** Antes de que la persona entre, un administrador puede corregir su correo y su teléfono. Sin teléfono escrito, queda el que había. */
export async function corregirContacto(query: Query, user: User, userId: string, input: Contacto) {
  const campos: Record<string, string> = {};
  const { email, phone } = await leerContacto(query, input, campos, { userId, movilObligatorio: false });
  revisar(campos);
  const [antes] = await query<{ invite_email: string | null; phone: string | null }>("select invite_email, phone from users where id=$1", [userId]);
  if (email !== antes.invite_email) {
    await query("update users set invite_email=$2 where id=$1", [userId, email]);
    await audit(query, user, "correo_de_invitacion_corregido", "user", userId);
  }
  if (phone && phone !== antes.phone) {
    await query("update users set phone=$2 where id=$1", [userId, phone]);
    await audit(query, user, "contacto_actualizado", "user", userId); // sin el número
  }
}

/** Cuenta sin contraseña utilizable: la primera llega con la invitación (email-reset.ts). */
export async function crearInvitado(query: Query, user: User, cuenta: { name: string; username: string; role: User["role"]; email: string; phone?: string | null }) {
  if ((await query("select 1 from users where username=$1", [cuenta.username])).length) throw new UserError("Ese usuario ya existe.");
  const id = newId("usr");
  await query(
    "insert into users (id, clinic_id, full_name, username, password_hash, role, invite_email, phone, invite_expires_at) values ($1,$2,$3,$4,'-',$5,$6,$7, now())",
    [id, user.clinicId, cuenta.name, cuenta.username, cuenta.role, cuenta.email, cuenta.phone ?? null],
  );
  await audit(query, user, "usuario_creado", "user", id, cuenta.role);
  return id;
}

export async function insertUser(query: Query, clinicId: string, role: User["role"], input: NewUser): Promise<string> {
  const fullName = input.fullName.trim().slice(0, 120);
  if (fullName.length < 3) throw new UserError("Escriba el nombre completo.");
  const username = usuarioValido(input.username);
  assertPassword(input.password);
  const taken = await query("select 1 from users where username=$1", [username]);
  if (taken.length) throw new UserError("Ese usuario ya existe.");
  const id = newId("usr");
  await query(
    `insert into users (id, clinic_id, full_name, username, password_hash, role, phone, wa_soporte_at, wa_soporte_texto, must_change, specialty)
     values ($1,$2,$3,$4,$5,$6,$7, case when $8::text is not null then now() end, $8, $9, $10)`,
    [id, clinicId, fullName, username, await hashPassword(input.password), role, input.phone ?? null, input.phone && input.whatsapp ? ACEPTO_WHATSAPP : null, !!input.inicial, input.specialty ?? ""],
  );
  return id;
}

export function assertPassword(password: string) {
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
  requireAdmin(user);
  return transaction(async (query) => {
    const id = await insertUser(query, user.clinicId, "asistente", { ...input, inicial: true });
    await audit(query, user, "usuario_creado", "user", id);
  });
}

export function deactivateUser(user: User, id: string) {
  requireAdmin(user);
  return transaction(async (query) => {
    const rows = await query("update users set active=false, email=null where id=$1 and clinic_id=$2 and role='asistente' returning id", [id, user.clinicId]);
    if (!rows.length) throw new UserError("Usuario no encontrado.");
    await query("delete from sessions where user_id=$1", [id]);
    await query("delete from webauthn_credentials where user_id=$1", [id]);
    await audit(query, user, "usuario_desactivado", "user", id);
  });
}

export function reactivateUser(user: User, id: string) {
  requireAdmin(user);
  return transaction(async (query) => {
    const rows = await query("update users set active=true where id=$1 and clinic_id=$2 and role='asistente' returning id", [id, user.clinicId]);
    if (!rows.length) throw new UserError("Usuario no encontrado.");
    await audit(query, user, "usuario_reactivado", "user", id);
  });
}

export async function listUsers(user: User) {
  requireAdmin(user);
  return sql<{
    id: string; full_name: string; username: string; role: User["role"]; active: boolean;
    must_change: boolean; invite_email: string | null; invite_expires_at: Date | null; invite_sent_at: Date | null;
    phone: string | null; ya_entro: boolean; temp_at: Date | null;
  }>(
    "select id, full_name, username, role, active, must_change, invite_email, invite_expires_at, invite_sent_at, phone, ya_entro, temp_at from users where clinic_id=$1 order by created_at, id",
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

/** Quita el bloqueo por intentos fallidos de una cuenta que acaba de demostrar quién es. */
export function clearLockout(userId: string, username: string) {
  for (const key of [`ingreso:${username}`, `recuperar:${username}`, `confirmar:${userId}`]) failures.delete(key);
}

const INGRESO_MALO = "Usuario o contraseña incorrectos.";
export const VENCIDA = "Esa clave temporal venció. Pida al administrador del consultorio que le reenvíe la invitación o le dé otra.";

/** La clave es la temporal correcta: antes de ver nada hay que crear la contraseña. */
export class CrearClave extends UserError {
  /** En el primer ingreso se muestra su teléfono, para que decida sobre los avisos por WhatsApp. */
  constructor(mensaje: string, public telefono: string | null = null) {
    super(mensaje);
  }
}

type Cuenta = { id: string; password_hash: string; invite_expires_at: Date | null; must_change: boolean; phone: string | null; ya_entro: boolean };
const cuentaDe = async (name: string) =>
  (await sql<Cuenta>("select id, password_hash, invite_expires_at, must_change, phone, ya_entro from users where username=$1 and active", [name]))[0];

export async function login(username: string, password: string, days: number = SESSION_DAYS): Promise<string> {
  const name = username.trim().toLowerCase();
  const userId = await limited(`ingreso:${name}`, INGRESO_MALO, async () => {
    const cuenta = await cuentaDe(name);
    const pendiente = !!cuenta?.invite_expires_at;
    const ok = await verifyPassword(pendiente ? normalizeCode(password) : password, cuenta?.password_hash ?? DUMMY_HASH);
    if (!cuenta || !ok) return null;
    const movil = cuenta.ya_entro ? null : cuenta.phone;
    if (pendiente) throw new CrearClave(new Date(cuenta.invite_expires_at!) > new Date() ? "Cree su contraseña para entrar." : VENCIDA, movil);
    if (cuenta.must_change) throw new CrearClave("Cree su contraseña para entrar.", movil);
    return cuenta.id;
  });
  return createSession(userId, days);
}

/**
 * Primer ingreso, o ingreso con clave temporal: la cambia por una contraseña propia.
 * El correo al que llegó la invitación queda confirmado aquí, no antes. Con una clave que entregó un administrador
 * no se confirma: nada demuestra que ese correo le llegue.
 * El permiso de avisos por WhatsApp lo da la propia persona en este paso.
 */
export async function activarCuenta(username: string, temporal: string, password: string, contacto?: { prefijo: string; telefono: string; whatsapp: boolean }): Promise<string> {
  assertPassword(password);
  const name = username.trim().toLowerCase();
  if (normalizeCode(password) === normalizeCode(temporal)) throw new UserError("La contraseña nueva no puede ser la clave temporal.");
  const phone = contacto?.telefono.trim() ? movilTitular(contacto.prefijo, contacto.telefono) : null;
  if (contacto?.telefono.trim() && !phone) revisar({ phone: TELEFONO_MALO });
  const nueva = await hashPassword(password);
  const userId = await limited(`ingreso:${name}`, INGRESO_MALO, async () => {
    const cuenta = await cuentaDe(name);
    // La temporal se copia del correo (sin distinguir guiones ni mayúsculas); la inicial, tal cual.
    const inicial = !cuenta?.invite_expires_at && !!cuenta?.must_change;
    const ok = await verifyPassword(inicial ? temporal : normalizeCode(temporal), cuenta?.password_hash ?? DUMMY_HASH);
    if (!cuenta || !(cuenta.invite_expires_at || cuenta.must_change) || !ok) return null;
    if (cuenta.invite_expires_at && new Date(cuenta.invite_expires_at) <= new Date()) throw new UserError(VENCIDA);
    return transaction(async (query) => {
      // Un solo uso: solo entra quien todavía encuentra esa misma clave temporal.
      const rows = await query<{ clinic_id: string }>(
        `update users u set password_hash=$3, must_change=false, ya_entro=true, invite_expires_at=null, invite_sent_at=null,
           invite_email = case when u.temp_at is null then null else u.invite_email end,
           email = case when u.temp_at is not null or u.invite_email is null then u.email
             when exists (select 1 from users o where lower(o.email)=lower(u.invite_email) and o.id<>u.id) then null else u.invite_email end
         where u.id=$1 and u.password_hash=$2 and (u.invite_expires_at is not null or u.must_change) returning clinic_id`,
        [cuenta.id, cuenta.password_hash, nueva],
      );
      if (!rows.length) return null;
      if (phone && !cuenta.ya_entro) {
        await query("update users set phone=$2, wa_soporte_at = case when $3::boolean then now() end, wa_soporte_texto = case when $3::boolean then $4 end where id=$1", [
          cuenta.id, phone, contacto!.whatsapp, ACEPTO_WHATSAPP,
        ]);
      }
      await query("delete from sessions where user_id=$1", [cuenta.id]);
      await audit(query, { id: cuenta.id, clinicId: rows[0].clinic_id } as User, "cuenta_activada", "user", cuenta.id);
      return cuenta.id;
    });
  });
  return createSession(userId);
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
    `select u.id, u.clinic_id as "clinicId", u.full_name as "fullName", u.role, c.name as "clinicName", s.created_at as ingreso
     , (select d.id from doctors d where d.user_id=u.id) as "doctorId"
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

export async function contactoDe(userId: string): Promise<{ phone: string | null; acepta: boolean }> {
  const [fila] = await sql<{ phone: string | null; acepta: boolean }>("select phone, wa_soporte_at is not null as acepta from users where id=$1", [userId]);
  return fila ?? { phone: null, acepta: false };
}

/** Teléfono del titular de la cuenta y su consentimiento. Al odontólogo no puede quedarle vacío. */
export async function guardarContacto(user: User, input: { prefijo: string; telefono: string; whatsapp: boolean }) {
  const escrito = input.telefono.trim();
  const phone = escrito ? movilTitular(input.prefijo, escrito) : null;
  if (escrito ? !phone : user.role === "odontologo") throw new UserError(TELEFONO_MALO);
  await transaction(async (query) => {
    // La fecha aceptada se conserva mientras no cambie el número ni se quite la casilla.
    await query(
      `update users set phone=$2,
         wa_soporte_at = case when $3::boolean then case when phone=$2 and wa_soporte_at is not null then wa_soporte_at else now() end end,
         wa_soporte_texto = case when $3::boolean then case when phone=$2 and wa_soporte_texto is not null then wa_soporte_texto else $4 end end
       where id=$1`,
      [user.id, phone, input.whatsapp && phone !== null, ACEPTO_WHATSAPP],
    );
    await audit(query, user, "contacto_actualizado", "user", user.id); // sin el número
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

// Sin 0/O ni 1/I/L, para copiarlo a mano sin confundirse.
export const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const normalizeCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

export async function hasRecoveryCode(user: User): Promise<boolean> {
  return (await sql("select 1 from users where id=$1 and recovery_hash is not null", [user.id])).length > 0;
}

/** Devuelve el código una sola vez: en la base queda solo su huella. El anterior deja de servir. */
export async function createRecoveryCode(user: User, password: string): Promise<string> {
  requireAdmin(user);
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
        `update users set password_hash=$3, recovery_hash=null, must_change=false, ya_entro=true, invite_expires_at=null, invite_sent_at=null
         where username=$1 and recovery_hash=$2 and active and role in ('odontologo','admin') returning id, clinic_id`,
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
