import { randomBytes } from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { confirmPassword, createSession } from "./accounts";
import { audit, User, UserError } from "./core";
import { sql, transaction } from "./db";

/**
 * Ingreso con huella o Face ID (passkeys). El dominio sale SOLO de la variable APP_ORIGIN, nunca de
 * las cabeceras de la petición. Sin APP_ORIGIN https (o con PASSKEYS=off) la función queda apagada
 * y el ingreso con usuario y contraseña sigue igual.
 */
const CHALLENGE_MINUTES = 5;
const MAX_PENDING_CHALLENGES = 500;
const MAX_PASSKEYS = 5;
const NOT_AVAILABLE = "La huella no está disponible en este momento. Use su usuario y contraseña.";
const NOT_VERIFIED = "No se pudo verificar la huella. Use su usuario y contraseña.";

export function passkeyConfig(env: Record<string, string | undefined> = process.env): { origin: string; rpID: string } | null {
  const raw = env.APP_ORIGIN?.trim();
  if (!raw || env.PASSKEYS === "off") return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const local = url.hostname === "localhost";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return null;
  if (url.origin !== raw.replace(/\/+$/, "")) return null;
  return { origin: url.origin, rpID: url.hostname };
}

export function passkeysEnabled(): boolean {
  return passkeyConfig() !== null;
}

function requireConfig() {
  const config = passkeyConfig();
  if (!config) throw new UserError(NOT_AVAILABLE);
  return config;
}

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const unb64 = (text: string) => new Uint8Array(Buffer.from(text, "base64url"));

async function saveChallenge(purpose: "registro" | "ingreso", challenge: string, userId: string | null): Promise<string> {
  await sql("delete from webauthn_challenges where expires_at < now()");
  const pending = await sql<{ n: string }>("select count(*)::text as n from webauthn_challenges");
  if (Number(pending[0].n) >= MAX_PENDING_CHALLENGES) throw new UserError("Demasiados intentos en este momento. Espere unos minutos.");
  const id = randomBytes(24).toString("base64url");
  await sql(
    "insert into webauthn_challenges (id, challenge, purpose, user_id, expires_at) values ($1,$2,$3,$4, now() + make_interval(mins => $5))",
    [id, challenge, purpose, userId, CHALLENGE_MINUTES],
  );
  return id;
}

/** Un reto sirve una sola vez y solo si no ha vencido. */
async function takeChallenge(id: string, purpose: "registro" | "ingreso") {
  const rows = await sql<{ challenge: string; user_id: string | null }>(
    "delete from webauthn_challenges where id=$1 and purpose=$2 and expires_at > now() returning challenge, user_id",
    [String(id).slice(0, 80), purpose],
  );
  return rows[0] ?? null;
}

export type PasskeyInfo = { id: string; name: string; created_at: string; last_used_at: string | null; backed_up: boolean };

export function listPasskeys(user: User) {
  return sql<PasskeyInfo>(
    "select id, name, created_at, last_used_at, backed_up from webauthn_credentials where user_id=$1 order by created_at",
    [user.id],
  );
}

/** Paso 1 del registro: pide la contraseña y devuelve las opciones para el navegador. */
export async function startPasskeyRegistration(user: User, password: string) {
  const config = requireConfig();
  await confirmPassword(user, password);
  const mine = await sql<{ id: string; transports: string[] | null }>("select id, transports from webauthn_credentials where user_id=$1", [user.id]);
  if (mine.length >= MAX_PASSKEYS) throw new UserError(`Ya tiene ${MAX_PASSKEYS} equipos registrados. Quite alguno para agregar otro.`);
  await sql("update users set webauthn_user_id=$2 where id=$1 and webauthn_user_id is null", [user.id, randomBytes(32).toString("base64url")]);
  const rows = await sql<{ username: string; full_name: string; webauthn_user_id: string }>(
    "select username, full_name, webauthn_user_id from users where id=$1",
    [user.id],
  );
  const options = await generateRegistrationOptions({
    rpName: user.clinicName || "Consultorio",
    rpID: config.rpID,
    userName: rows[0].username,
    userDisplayName: rows[0].full_name,
    userID: unb64(rows[0].webauthn_user_id),
    attestationType: "none",
    excludeCredentials: mine.map((c) => ({ id: c.id, transports: c.transports ?? undefined })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  const challengeId = await saveChallenge("registro", options.challenge, user.id);
  return { options, challengeId };
}

/** Paso 2 del registro: verifica la respuesta del equipo y guarda la credencial. */
export async function finishPasskeyRegistration(user: User, challengeId: string, response: RegistrationResponseJSON, name: string) {
  const config = requireConfig();
  const taken = await takeChallenge(challengeId, "registro");
  if (!taken || taken.user_id !== user.id) throw new UserError("El registro venció. Inténtelo de nuevo.");
  let verified;
  try {
    verified = await verifyRegistrationResponse({
      response,
      expectedChallenge: taken.challenge,
      expectedOrigin: config.origin,
      expectedRPID: config.rpID,
      requireUserVerification: true,
    });
  } catch {
    throw new UserError("No se pudo registrar este equipo. Inténtelo de nuevo.");
  }
  if (!verified.verified) throw new UserError("No se pudo registrar este equipo. Inténtelo de nuevo.");
  const { credential, credentialDeviceType, credentialBackedUp } = verified.registrationInfo;
  const label = name.trim().slice(0, 40) || "Mi equipo";
  await transaction(async (query) => {
    const count = await query<{ n: string }>("select count(*)::text as n from webauthn_credentials where user_id=$1", [user.id]);
    if (Number(count[0].n) >= MAX_PASSKEYS) throw new UserError(`Ya tiene ${MAX_PASSKEYS} equipos registrados.`);
    const exists = await query("select 1 from webauthn_credentials where id=$1", [credential.id]);
    if (exists.length) throw new UserError("Este equipo ya estaba registrado.");
    await query(
      `insert into webauthn_credentials (id, user_id, public_key, sign_count, transports, backed_up, device_type, rp_id, name)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        credential.id, user.id, Buffer.from(credential.publicKey), credential.counter,
        credential.transports ?? response.response.transports ?? null,
        credentialBackedUp, credentialDeviceType, config.rpID, label,
      ],
    );
    await audit(query, user, "huella_registrada", "user", user.id, label);
  });
}

export async function removePasskey(user: User, id: string) {
  await transaction(async (query) => {
    const rows = await query("delete from webauthn_credentials where id=$1 and user_id=$2 returning id", [id, user.id]);
    if (!rows.length) throw new UserError("Equipo no encontrado.");
    await audit(query, user, "huella_quitada", "user", user.id);
  });
}

/** Ingreso, paso 1: opciones sin usuario (la huella ya sabe a quién pertenece). */
export async function startPasskeyLogin() {
  const config = requireConfig();
  const options = await generateAuthenticationOptions({ rpID: config.rpID, userVerification: "required" });
  const challengeId = await saveChallenge("ingreso", options.challenge, null);
  return { options, challengeId };
}

/** Ingreso, paso 2: verifica la firma y abre una sesión normal. Devuelve el token de sesión. */
export async function finishPasskeyLogin(challengeId: string, response: AuthenticationResponseJSON, days: number): Promise<string> {
  const config = requireConfig();
  const taken = await takeChallenge(challengeId, "ingreso");
  if (!taken) throw new UserError(NOT_VERIFIED);
  const rows = await sql<{
    id: string; user_id: string; public_key: Uint8Array; sign_count: string; transports: string[] | null;
    clinic_id: string; webauthn_user_id: string | null;
  }>(
    `select c.id, c.user_id, c.public_key, c.sign_count, c.transports, u.clinic_id, u.webauthn_user_id
     from webauthn_credentials c join users u on u.id=c.user_id
     where c.id=$1 and c.rp_id=$2 and u.active`,
    [String(response.id).slice(0, 400), config.rpID],
  );
  const row = rows[0];
  if (!row || !row.webauthn_user_id) throw new UserError(NOT_VERIFIED);
  // La huella debe decir que es de ese mismo usuario.
  if (response.response.userHandle !== row.webauthn_user_id) throw new UserError(NOT_VERIFIED);
  const stored = Number(row.sign_count);
  let verified;
  try {
    verified = await verifyAuthenticationResponse({
      response,
      expectedChallenge: taken.challenge,
      expectedOrigin: config.origin,
      expectedRPID: config.rpID,
      credential: { id: row.id, publicKey: new Uint8Array(row.public_key), counter: stored, transports: row.transports ?? undefined },
      requireUserVerification: true,
    });
  } catch {
    throw new UserError(NOT_VERIFIED);
  }
  if (!verified.verified) throw new UserError(NOT_VERIFIED);
  const next = verified.authenticationInfo.newCounter;
  // Las huellas sincronizadas (iCloud, Google) mandan siempre 0; solo un contador que retrocede es sospechoso.
  const suspicious = (stored > 0 || next > 0) && next <= stored;
  const actor = { id: row.user_id, clinicId: row.clinic_id } as User;
  if (suspicious) {
    await audit(sql, actor, "huella_rechazada", "user", row.user_id, "contador");
    throw new UserError(NOT_VERIFIED);
  }
  await transaction(async (query) => {
    await query("update webauthn_credentials set sign_count=$2, last_used_at=now() where id=$1", [row.id, next]);
    await audit(query, actor, "ingreso_huella", "user", row.user_id);
  });
  return createSession(row.user_id, days);
}
