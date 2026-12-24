/**
 * Correo de la cuenta y recuperación de usuario y contraseña por código. Reglas: el correo solo vale
 * después de confirmarlo; los códigos vencen a los 15 minutos, admiten 5 intentos y se usan una vez;
 * pedir un restablecimiento responde igual exista o no el correo.
 */
import { randomInt, timingSafeEqual } from "node:crypto";
import { assertPassword, clearLockout, CODE_ALPHABET, CORREO_EN_USO, confirmPassword, createSession, normalizeCode } from "./accounts";
import { CORREO_MALO, correoValido } from "./contacto";
import { audit, newId, User, UserError } from "./core";
import { sql, transaction } from "./db";
import { carta } from "./correo-plantilla";
import { CONTACTO, correoActivo, enviarCorreo, MAX_POR_CORREO, MINUTOS } from "./mail";
import { hashPassword } from "./password";
import { requireAdmin } from "./permisos";
import { firmar, secreto } from "./support/public";

const MAX_INTENTOS = 5;
// Topes en 24 horas.
export const MAX_POR_IP = 15;
export const MAX_INTENTOS_IP = 20;

export const RESPUESTA_GENERICA = "Si el correo está registrado, te llegará un mensaje.";
export const CODIGO_INVALIDO = "El código no es válido o ya venció. Pide uno nuevo.";
export const DEMASIADOS = "Demasiados intentos. Espera unas horas antes de volver a probar.";
const NO_ENVIADO = "No se pudo enviar el correo. Inténtelo más tarde.";

type Proposito = "confirmar" | "restablecer" | "cambio";
const MAX_POR_CUENTA = 10; // códigos de confirmación que puede pedir una cuenta en 24 horas

export function normalizarCorreo(texto: string): string {
  const correo = String(texto ?? "").trim().toLowerCase();
  if (!correoValido(correo)) throw new UserError(CORREO_MALO);
  return correo;
}

/** Anota un uso en cada contador, de forma atómica, o ninguno si alguno ya llegó a su tope. */
async function reservar(cupos: [tipo: string, valor: string, maximo: number][]): Promise<boolean> {
  const clave = await secreto();
  return transaction(async (query) => {
    await query("select pg_advisory_xact_lock(14)");
    await query("delete from email_hits where at < now() - interval '24 hours'");
    const filas: [string, string][] = [];
    for (const [tipo, valor, maximo] of cupos) {
      const huella = firmar(clave, `${tipo}:${valor}`);
      const [{ n }] = await query<{ n: number }>("select count(*)::int as n from email_hits where kind=$1 and key_hash=$2", [tipo, huella]);
      if (!(n < maximo)) return false;
      filas.push([tipo, huella]);
    }
    for (const fila of filas) await query("insert into email_hits (kind, key_hash) values ($1,$2)", fila);
    return true;
  });
}

const cupoPedido = (correo: string, ip: string) => reservar([["correo", correo, MAX_POR_CORREO], ["ip", ip, MAX_POR_IP]]);
/** Tope de envíos de toda la instalación, por debajo de los 100 diarios del plan gratis de Resend. */
const cupoEnvio = () => reservar([["envio", "todos", Number(process.env.RESET_EMAIL_DAILY_LIMIT || 80)]]);

/** Los avisos de soporte salen del mismo tope diario, dejando siempre una reserva para recuperar contraseñas. */
const RESERVA_RECUPERACION = 30;
const MAX_AVISOS_POR_CUENTA = 10;
const topeAvisos = () => Math.max(0, Number(process.env.RESET_EMAIL_DAILY_LIMIT || 80) - RESERVA_RECUPERACION);
/** Para lo que solo se hace una vez al día por número o cuenta. */
export const unaVezAlDia = (tipo: string, valor: string) => reservar([[tipo, valor, 1]]);
export const reservarAviso = (userId: string) => reservar([["envio", "todos", topeAvisos()], ["aviso", userId, MAX_AVISOS_POR_CUENTA]]);

/** ¿Queda cupo ahora? Sin reservarlo: sirve para no prometer un correo que no va a salir. */
export async function puedeAvisarPorCorreo(userId: string): Promise<boolean> {
  const clave = await secreto();
  const usados = async (tipo: string, valor: string) =>
    (await sql<{ n: number }>("select count(*)::int as n from email_hits where kind=$1 and key_hash=$2 and at > now() - interval '24 hours'", [tipo, firmar(clave, `${tipo}:${valor}`)]))[0].n;
  return (await usados("envio", "todos")) < topeAvisos() && (await usados("aviso", userId)) < MAX_AVISOS_POR_CUENTA;
}

const huellaCodigo = async (userId: string, proposito: Proposito, codigo: string) =>
  firmar(await secreto(), `codigo:${proposito}:${userId}:${normalizeCode(codigo)}`);

/** Crea el código (reemplaza al anterior) y lo devuelve como XXXX-XXXX. */
async function nuevoCodigo(userId: string, proposito: Proposito, correo: string): Promise<string> {
  const c = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
  await sql(
    `insert into email_codes (user_id, purpose, email, code_hash, expires_at) values ($1,$2,$3,$4, now() + make_interval(mins => $5))
     on conflict (user_id, purpose) do update set email=excluded.email, code_hash=excluded.code_hash, attempts=0, expires_at=excluded.expires_at`,
    [userId, proposito, correo, await huellaCodigo(userId, proposito, c), MINUTOS],
  );
  return `${c.slice(0, 4)}-${c.slice(4)}`;
}

/** Gasta un intento y compara. No consume: quien llama borra la fila dentro de su transacción. */
async function probarCodigo(userId: string, proposito: Proposito, codigo: string): Promise<{ email: string; code_hash: string } | null> {
  const [fila] = await sql<{ email: string; code_hash: string }>(
    `update email_codes set attempts = attempts + 1
     where user_id=$1 and purpose=$2 and attempts < $3 and expires_at > now() returning email, code_hash`,
    [userId, proposito, MAX_INTENTOS],
  );
  const dada = Buffer.from(await huellaCodigo(userId, proposito, codigo));
  if (!fila) return null;
  const guardada = Buffer.from(fila.code_hash);
  return dada.length === guardada.length && timingSafeEqual(dada, guardada) ? fila : null;
}

/** `sinConfirmar`: el que se escribió al darle de alta y todavía no ha demostrado que le llega. */
export async function correoDe(userId: string): Promise<{ correo: string | null; pendiente: string | null; sinConfirmar?: string }> {
  const [fila] = await sql<{ correo: string | null; pendiente: string | null; sinConfirmar: string | null }>(
    `select u.email as correo, c.email as pendiente, case when u.email is null and u.invite_expires_at is null then u.invite_email end as "sinConfirmar" from users u
     left join email_codes c on c.user_id=u.id and c.purpose='confirmar' and c.expires_at > now() and c.attempts < $2
     where u.id=$1`,
    [userId, MAX_INTENTOS],
  );
  return { correo: fila?.correo ?? null, pendiente: fila?.pendiente ?? null, sinConfirmar: fila?.sinConfirmar ?? undefined };
}

async function enviarCodigo(user: User, proposito: Proposito, para: string, asunto: string, parrafos: string[], porQue: string) {
  const userId = user.id;
  if (!(await cupoEnvio())) throw new UserError(NO_ENVIADO);
  const codigo = await nuevoCodigo(userId, proposito, para);
  // Sin el usuario: la dirección que se está confirmando puede estar mal escrita y ser de otra persona.
  if (!(await enviarCorreo({ para, asunto, ...carta({ nombre: user.fullName, codigo, parrafos, porQue }), idempotencia: newId(proposito) }))) {
    await sql("delete from email_codes where user_id=$1 and purpose=$2", [userId, proposito]);
    throw new UserError(NO_ENVIADO);
  }
}

/** Para cambiar el correo sin escribir la contraseña: un código a la dirección que ya está confirmada. */
export async function pedirCodigoActual(user: User, ip: string) {
  if (!correoActivo()) throw new UserError(NO_ENVIADO);
  const { correo } = await correoDe(user.id);
  if (!correo) throw new UserError("Todavía no tienes un correo confirmado.");
  if (!(await cupoPedido(correo, ip))) throw new UserError(DEMASIADOS);
  await enviarCodigo(user, "cambio", correo, "Código para cambiar tu correo en Citadent",
    [`Pidieron cambiar el correo de tu cuenta. El código sirve una sola vez y vence en ${MINUTOS} minutos.`, "Si no lo pediste, no lo compartas y cambia tu contraseña."],
    "Recibes este correo porque se pidió cambiar el correo de tu cuenta de Citadent.");
}

/**
 * Manda un código a la dirección nueva; hasta confirmarlo nada cambia. Añadir el primer correo no pide nada más;
 * cambiar uno confirmado pide la contraseña actual o el código enviado al anterior.
 */
export async function pedirConfirmacion(user: User, texto: string, password: string, ip: string, codigoActual = "") {
  if (!correoActivo()) throw new UserError(NO_ENVIADO);
  const correo = normalizarCorreo(texto);
  const { correo: actual } = await correoDe(user.id);
  if (actual) {
    if (codigoActual.trim()) {
      if (!(await reservar([["intento", ip, MAX_INTENTOS_IP]]))) throw new UserError(DEMASIADOS);
      const fila = await probarCodigo(user.id, "cambio", codigoActual);
      if (!fila || fila.email !== actual) throw new UserError(CODIGO_INVALIDO);
      await sql("delete from email_codes where user_id=$1 and purpose='cambio'", [user.id]);
    } else if (password) await confirmPassword(user, password);
    else throw new UserError("Para cambiar el correo escribe tu contraseña actual o el código enviado a tu correo actual.");
  }
  if (!(await reservar([["correo", correo, MAX_POR_CORREO], ["ip", ip, MAX_POR_IP], ["cuenta", user.id, MAX_POR_CUENTA]]))) throw new UserError(DEMASIADOS);
  await enviarCodigo(user, "confirmar", correo, "Confirma tu correo en Citadent",
    [`Para confirmar este correo, escribe el código en Ajustes → Mi cuenta. Sirve una sola vez y vence en ${MINUTOS} minutos.`, "Si no lo pediste, ignora este mensaje."],
    "Recibes este correo porque se pidió registrar esta dirección en una cuenta de Citadent.");
}

export async function confirmarCorreo(user: User, codigo: string, ip: string) {
  if (!(await reservar([["intento", ip, MAX_INTENTOS_IP]]))) throw new UserError(DEMASIADOS);
  const fila = await probarCodigo(user.id, "confirmar", codigo);
  if (!fila) throw new UserError(CODIGO_INVALIDO);
  const anterior = await transaction(async (query) => {
    const mio = await query("delete from email_codes where user_id=$1 and purpose='confirmar' and code_hash=$2 returning 1", [user.id, fila.code_hash]);
    if (!mio.length) throw new UserError(CODIGO_INVALIDO);
    // Solo se dice a quien ya demostró que el buzón es suyo.
    if ((await query("select 1 from users where lower(email)=$1 and id<>$2", [fila.email, user.id])).length) {
      throw new UserError(CORREO_EN_USO);
    }
    const [{ email }] = await query<{ email: string | null }>("select email from users where id=$1 for update", [user.id]);
    await query("update users set email=$2, invite_email=null where id=$1", [user.id, fila.email]);
    await query("delete from email_codes where user_id=$1", [user.id]);
    await audit(query, user, "correo_confirmado", "user", user.id);
    return email && email.toLowerCase() !== fila.email ? email : null;
  });
  // Si cambió, se entera la dirección anterior.
  if (anterior && (await cupoEnvio())) {
    await enviarCorreo({
      para: anterior,
      asunto: "El correo de tu cuenta de Citadent cambió",
      ...carta({
        nombre: user.fullName,
        parrafos: ["El correo de recuperación de tu cuenta de Citadent se cambió por otro.", `Si no fuiste tú, escribe a ${CONTACTO}.`],
        porQue: "Recibes este correo porque esta era la dirección de tu cuenta de Citadent.",
      }),
      idempotencia: newId("cambio"),
    });
  }
}

/**
 * Lo que se hace antes de responder es igual exista o no el correo. Devuelve el resto del trabajo
 * (buscar la cuenta y enviar) para ejecutarlo DESPUÉS de responder, así el tiempo no delata nada.
 */
export async function solicitarRestablecimiento(texto: string, ip: string): Promise<() => Promise<void>> {
  if (!correoActivo()) throw new UserError("La recuperación por correo no está disponible.");
  const correo = normalizarCorreo(texto);
  if (!(await cupoPedido(correo, ip))) throw new UserError(DEMASIADOS);
  return async () => {
    try {
      const [cuenta] = await sql<{ id: string; username: string; full_name: string }>("select id, username, full_name from users where lower(email)=$1 and active", [correo]);
      if (!cuenta) return;
      if (!(await cupoEnvio())) return void console.warn("correo: tope diario de envíos alcanzado");
      const codigo = await nuevoCodigo(cuenta.id, "restablecer", correo);
      await enviarCorreo({
        para: correo,
        asunto: "Tu código para entrar a Citadent",
        ...carta({
          nombre: cuenta.full_name,
          codigo,
          usuario: cuenta.username,
          parrafos: [`Escribe el código en la pantalla de recuperación junto con tu contraseña nueva. Sirve una sola vez y vence en ${MINUTOS} minutos.`, "Si no lo pediste, no hagas nada: tu contraseña sigue igual."],
          porQue: "Recibes este correo porque se pidió recuperar el acceso a tu cuenta de Citadent.",
        }),
        idempotencia: newId("restablecer"),
      });
    } catch (err) {
      console.error("correo: fallo al preparar el restablecimiento:", err instanceof Error ? err.name : "desconocido");
    }
  };
}

/** Cambia la contraseña con el código recibido, cierra todo lo abierto y devuelve el token de una sesión nueva. */
export async function restablecerConCodigo(texto: string, codigo: string, nueva: string, ip: string): Promise<string> {
  if (!correoActivo()) throw new UserError("La recuperación por correo no está disponible.");
  const correo = normalizarCorreo(texto);
  assertPassword(nueva);
  if (!(await reservar([["intento", ip, MAX_INTENTOS_IP]]))) throw new UserError(DEMASIADOS);
  const hash = await hashPassword(nueva);
  const [cuenta] = await sql<{ id: string; clinic_id: string; username: string }>(
    "select id, clinic_id, username from users where lower(email)=$1 and active",
    [correo],
  );
  const fila = await probarCodigo(cuenta?.id ?? "-", "restablecer", codigo);
  if (!cuenta || !fila || fila.email !== correo) throw new UserError(CODIGO_INVALIDO);
  await transaction(async (query) => {
    const mio = await query("delete from email_codes where user_id=$1 and purpose='restablecer' and code_hash=$2 returning 1", [cuenta.id, fila.code_hash]);
    if (!mio.length) throw new UserError(CODIGO_INVALIDO);
    // Vale más que una clave temporal pendiente: demostró que el buzón es suyo.
    await query("update users set password_hash=$2, must_change=false, ya_entro=true, invite_email=null, invite_expires_at=null, invite_sent_at=null where id=$1", [cuenta.id, hash]);
    await query("delete from sessions where user_id=$1", [cuenta.id]);
    await query("delete from webauthn_credentials where user_id=$1", [cuenta.id]);
    await query("delete from email_codes where user_id=$1", [cuenta.id]);
    await audit(query, { id: cuenta.id, clinicId: cuenta.clinic_id } as User, "contraseña_restablecida_correo", "user", cuenta.id);
  });
  clearLockout(cuenta.id, cuenta.username);
  return createSession(cuenta.id);
}

export const HORAS_INVITACION = 48;

/**
 * Manda (o vuelve a mandar) la clave temporal con la que un médico entra por primera vez. Reemplaza la anterior.
 * En la base queda solo su huella; nadie más la ve. Devuelve "" si salió o el motivo si no salió.
 */
export async function enviarInvitacion(admin: User, userId: string): Promise<string> {
  const [c] = await sql<{ username: string; full_name: string; invite_email: string }>(
    "select username, full_name, invite_email from users where id=$1 and clinic_id=$2 and active and invite_expires_at is not null",
    [userId, admin.clinicId],
  );
  if (!c) return "Esa cuenta no está esperando una invitación.";
  if (!correoActivo()) return "El envío de correos no está configurado.";
  if (!(await reservar([["correo", c.invite_email, MAX_POR_CORREO], ["cuenta", userId, MAX_POR_CUENTA]])) || !(await cupoEnvio())) {
    return "Se llegó al tope de correos. Pruebe mañana.";
  }
  const clave = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
  // Caduca y queda sin enviar hasta que el correo salga de verdad.
  await sql(
    "update users set password_hash=$2, invite_sent_at=null, temp_by=null, temp_at=null, invite_expires_at = now() + make_interval(hours => $3) where id=$1",
    [userId, await hashPassword(clave), HORAS_INVITACION],
  );
  const enviado = await enviarCorreo({
    para: c.invite_email,
    asunto: `Su acceso a Citadent en ${admin.clinicName}`,
    ...carta({
      nombre: c.full_name,
      codigo: `${clave.slice(0, 4)}-${clave.slice(4)}`,
      clave: true,
      usuario: c.username,
      parrafos: [
        `${admin.fullName} te invitó a usar Citadent en ${admin.clinicName}. En la pantalla de ingreso escribe tu usuario y esta clave: la app te pedirá crear tu contraseña. Sirve una sola vez y vence en ${HORAS_INVITACION} horas.`,
        `Si no esperabas este correo, no hagas nada y avisa a ${CONTACTO}.`,
      ],
      porQue: "Recibes este correo porque un consultorio registró esta dirección para darte acceso a Citadent.",
    }),
    idempotencia: newId("invitacion"),
  });
  if (!enviado) return "No se pudo enviar el correo. Revise la dirección y pulse «Reenviar».";
  await transaction(async (query) => {
    await query("update users set invite_sent_at=now() where id=$1", [userId]);
    await audit(query, admin, "invitacion_enviada", "user", userId);
  });
  return "";
}

export const HORAS_TEMPORAL = 24;
// En 24 horas: para una misma persona y por cada administrador.
const MAX_TEMPORALES_CUENTA = 5;
const MAX_TEMPORALES_ADMIN = 20;

/**
 * Clave temporal que un administrador entrega en persona, para quien no recibe el correo o no puede entrar.
 * Solo se devuelve aquí (en la base queda su huella): no va a registros, auditoría ni correo.
 * Anula la contraseña o clave anterior, cierra sus sesiones y avisa a la persona.
 */
export async function darClaveTemporal(admin: User, userId: string): Promise<{ clave: string; usuario: string; avisado: boolean }> {
  requireAdmin(admin);
  if (userId === admin.id) throw new UserError("No puede darse una clave a sí mismo: cambie su contraseña en «Mi cuenta».");
  const [c] = await sql<{ role: User["role"]; username: string; full_name: string; correo: string | null }>(
    "select role, username, full_name, coalesce(email, invite_email) as correo from users where id=$1 and clinic_id=$2 and active",
    [userId, admin.clinicId],
  );
  if (!c) throw new UserError("Usuario no encontrado.");
  if (c.role === "odontologo") throw new UserError("Al dueño nadie puede dársela: la recupera por correo o con su código de recuperación.");
  if (!(await reservar([["temporal", userId, MAX_TEMPORALES_CUENTA], ["temporal_admin", admin.id, MAX_TEMPORALES_ADMIN]]))) throw new UserError(DEMASIADOS);
  const clave = Array.from({ length: 12 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
  const hash = await hashPassword(clave);
  await transaction(async (query) => {
    await query(
      `update users set password_hash=$2, ya_entro = ya_entro or (invite_expires_at is null and not must_change), must_change=false, invite_sent_at=null,
         invite_expires_at = now() + make_interval(hours => $3), temp_by=$4, temp_at=now(), temp_visto=false where id=$1`,
      [userId, hash, HORAS_TEMPORAL, admin.id],
    );
    for (const tabla of ["sessions", "webauthn_credentials", "email_codes"]) await query(`delete from ${tabla} where user_id=$1`, [userId]);
    await audit(query, admin, "clave_temporal_dada", "user", userId);
  });
  clearLockout(userId, c.username);
  const avisado = !!c.correo && correoActivo() && (await cupoEnvio()) && (await enviarCorreo({
    para: c.correo,
    asunto: "Le dieron una clave temporal en Citadent",
    ...carta({
      nombre: c.full_name,
      parrafos: ["Un administrador de su consultorio le dio una clave temporal. Si no lo pidió, avise.", `Puede escribir a ${CONTACTO}.`],
      porQue: "Recibes este correo porque esta es la dirección de tu cuenta de Citadent.",
    }),
    idempotencia: newId("temporal"),
  }));
  return { clave: `${clave.slice(0, 4)}-${clave.slice(4, 8)}-${clave.slice(8)}`, usuario: c.username, avisado };
}

/** La última clave temporal que le dieron y con la que ya se entró: se avisa dentro de la app. */
export async function claveTemporalDe(userId: string): Promise<{ por: string; fecha: Date; visto: boolean } | null> {
  const [fila] = await sql<{ por: string | null; fecha: Date; visto: boolean }>(
    `select (select a.full_name from users a where a.id=u.temp_by) as por, u.temp_at as fecha, u.temp_visto as visto
     from users u where u.id=$1 and u.temp_at is not null and u.invite_expires_at is null`,
    [userId],
  );
  return fila ? { por: fila.por ?? "Un administrador", fecha: new Date(fila.fecha), visto: fila.visto } : null;
}

export async function marcarAvisoTemporalVisto(user: User) {
  await sql("update users set temp_visto=true where id=$1", [user.id]);
}
