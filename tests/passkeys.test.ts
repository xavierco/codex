import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { darClaveTemporal } from "@/lib/email-reset";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import {
  addAssistant,
  changePassword,
  createRecoveryCode,
  deactivateUser,
  insertUser,
  recoverAccount,
 
  setupClinic,
  userBySession,
} from "@/lib/accounts";
import { sha256, User, UserError } from "@/lib/core";
import { closeDb, sql, transaction } from "@/lib/db";
import {
  finishPasskeyLogin,
  finishPasskeyRegistration,
  listPasskeys,
  passkeyConfig,
  removePasskey,
  startPasskeyLogin,
  startPasskeyRegistration,
} from "@/lib/passkeys";

const swa = vi.hoisted(() => {
  const state = {
    regId: "cred1",
    regVerified: true,
    regThrows: false,
    authCounter: 1,
    authVerified: true,
    authThrows: false,
  };
  return {
    state,
    generateRegistrationOptions: vi.fn(async () => ({ challenge: globalThis.crypto.randomUUID(), rp: { id: "app.test.example" } })),
    generateAuthenticationOptions: vi.fn(async () => ({ challenge: globalThis.crypto.randomUUID() })),
    verifyRegistrationResponse: vi.fn(async () => {
      if (state.regThrows) throw new Error("fallo interno de verificacion");
      return {
        verified: state.regVerified,
        registrationInfo: {
          credential: { id: state.regId, publicKey: new Uint8Array([1, 2, 3]), counter: 0, transports: ["internal"] },
          credentialDeviceType: "multiDevice",
          credentialBackedUp: true,
        },
      };
    }),
    verifyAuthenticationResponse: vi.fn(async () => {
      if (state.authThrows) throw new Error("firma invalida");
      return { verified: state.authVerified, authenticationInfo: { newCounter: state.authCounter } };
    }),
  };
});

vi.mock("@simplewebauthn/server", () => ({
  generateRegistrationOptions: swa.generateRegistrationOptions,
  generateAuthenticationOptions: swa.generateAuthenticationOptions,
  verifyRegistrationResponse: swa.verifyRegistrationResponse,
  verifyAuthenticationResponse: swa.verifyAuthenticationResponse,
}));

const PASS = "clave-pask-1234";
const ORIGIN = "https://app.test.example";
const RP_ID = "app.test.example";

const REG_RESPONSE = {
  id: "reg",
  rawId: "reg",
  type: "public-key",
  response: { clientDataJSON: "x", attestationObject: "x", transports: ["internal"] },
  clientExtensionResults: {},
} as unknown as RegistrationResponseJSON;

let dentist: User;
let seq = 0;

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  await setupClinic("Consultorio Passkeys", "", { fullName: "Dra Passkeys", username: "drapk", password: PASS });
  dentist = await userOf("drapk");
}, 60_000);

afterAll(async () => {
  await closeDb();
});

beforeEach(() => {
  process.env.APP_ORIGIN = ORIGIN;
  process.env.PASSKEYS = "on";
  Object.assign(swa.state, { regId: "cred1", regVerified: true, regThrows: false, authCounter: 1, authVerified: true, authThrows: false });
});

async function userOf(username: string): Promise<User> {
  const rows = await sql<{ id: string; clinic_id: string; full_name: string; role: User["role"]; clinic_name: string }>(
    "select u.id, u.clinic_id, u.full_name, u.role, c.name as clinic_name from users u join clinics c on c.id=u.clinic_id where u.username=$1",
    [username],
  );
  const r = rows[0];
  return { id: r.id, clinicId: r.clinic_id, fullName: r.full_name, role: r.role, clinicName: r.clinic_name };
}

async function nuevoAsistente(): Promise<User> {
  const username = `asis${++seq}`;
  await addAssistant(dentist, { fullName: "Asistente Prueba", username, password: PASS });
  return userOf(username);
}

async function nuevoOdontologo(): Promise<User> {
  const username = `odo${++seq}`;
  await transaction((q) => insertUser(q, dentist.clinicId, "odontologo", { fullName: "Dr Prueba", username, password: PASS }));
  return userOf(username);
}

/** Registra un equipo por el flujo completo (inicio + fin). */
async function registrar(user: User, credId: string, name = "Mi equipo") {
  swa.state.regId = credId;
  const { challengeId } = await startPasskeyRegistration(user, PASS);
  await finishPasskeyRegistration(user, challengeId, REG_RESPONSE, name);
}

/** Inserta una credencial directamente en la base (para pruebas que no pasan por el registro). */
async function insertCred(userId: string, credId: string, rpId = RP_ID) {
  await sql(
    "insert into webauthn_credentials (id, user_id, public_key, rp_id, name) values ($1,$2,$3,$4,'Prueba')",
    [credId, userId, Buffer.from([1, 2, 3]), rpId],
  );
}

async function handleOf(userId: string): Promise<string | undefined> {
  const rows = await sql<{ w: string | null }>("select webauthn_user_id as w from users where id=$1", [userId]);
  return rows[0].w ?? undefined;
}

function authResponse(credId: string, userHandle: string | undefined): AuthenticationResponseJSON {
  return {
    id: credId,
    rawId: credId,
    type: "public-key",
    response: { clientDataJSON: "x", authenticatorData: "x", signature: "x", userHandle },
    clientExtensionResults: {},
  } as unknown as AuthenticationResponseJSON;
}

/** Ingreso con huella completo: inicio + fin. */
async function ingresar(credId: string, userHandle: string | undefined, days = 7) {
  const { challengeId } = await startPasskeyLogin();
  return finishPasskeyLogin(challengeId, authResponse(credId, userHandle), days);
}

async function countWhere(table: string, where: string, params: unknown[]): Promise<number> {
  const rows = await sql<{ n: string }>(`select count(*)::text as n from ${table} where ${where}`, params);
  return Number(rows[0].n);
}

async function auditActions(entityId: string): Promise<string[]> {
  const rows = await sql<{ action: string }>("select action from audit_log where entity_id=$1 order by seq", [entityId]);
  return rows.map((r) => r.action);
}

/** Días que faltan para que venza la sesión, según la base. */
async function daysLeft(token: string): Promise<number> {
  const rows = await sql<{ secs: number }>("select extract(epoch from (expires_at - now())) as secs from sessions where token_hash=$1", [sha256(token)]);
  expect(rows.length).toBe(1);
  return Number(rows[0].secs) / 86_400;
}
const MARGIN_DAYS = 60 / 86_400;

describe("passkeyConfig", () => {
  it("sin APP_ORIGIN devuelve null", () => {
    expect(passkeyConfig({})).toBeNull();
  });

  it("http fuera de localhost devuelve null", () => {
    expect(passkeyConfig({ APP_ORIGIN: "http://app.x", PASSKEYS: "on" })).toBeNull();
  });

  it("https con PASSKEYS=on devuelve origin y rpID", () => {
    expect(passkeyConfig({ APP_ORIGIN: "https://app.x", PASSKEYS: "on" })).toEqual({ origin: "https://app.x", rpID: "app.x" });
  });

  it.each([undefined, "", "true", "1", "off"])("apagada por defecto: con APP_ORIGIN https y PASSKEYS=%s no se enciende", (PASSKEYS) => {
    expect(passkeyConfig({ APP_ORIGIN: "https://app.x", PASSKEYS })).toBeNull();
  });

  it("http en localhost es válido con rpID localhost", () => {
    expect(passkeyConfig({ APP_ORIGIN: "http://localhost:3000", PASSKEYS: "on" })).toEqual({ origin: "http://localhost:3000", rpID: "localhost" });
  });

  it("con ruta devuelve null", () => {
    expect(passkeyConfig({ APP_ORIGIN: "https://app.x/ruta", PASSKEYS: "on" })).toBeNull();
  });
});

describe("sin configuración", () => {
  it("startPasskeyLogin y startPasskeyRegistration lanzan UserError", async () => {
    delete process.env.APP_ORIGIN;
    await expect(startPasskeyLogin()).rejects.toBeInstanceOf(UserError);
    await expect(startPasskeyRegistration(dentist, PASS)).rejects.toBeInstanceOf(UserError);
  });
});

describe("startPasskeyRegistration", () => {
  it("con contraseña errada lanza error y no crea reto ni asigna webauthn_user_id", async () => {
    const u = await nuevoAsistente();
    await expect(startPasskeyRegistration(u, "contra-equivocada")).rejects.toThrow();
    expect(await countWhere("webauthn_challenges", "user_id=$1", [u.id])).toBe(0);
    expect(await handleOf(u.id)).toBeUndefined();
  });

  it("con la contraseña correcta crea reto 'registro' y asigna webauthn_user_id", async () => {
    const u = await nuevoAsistente();
    const { options, challengeId } = await startPasskeyRegistration(u, PASS);
    expect(options.challenge).toBeTruthy();
    expect(challengeId).toBeTruthy();
    const rows = await sql<{ purpose: string; user_id: string; challenge: string }>(
      "select purpose, user_id, challenge from webauthn_challenges where id=$1",
      [challengeId],
    );
    expect(rows.length).toBe(1);
    expect(rows[0].purpose).toBe("registro");
    expect(rows[0].user_id).toBe(u.id);
    expect(rows[0].challenge).toBe(options.challenge);
    expect(await handleOf(u.id)).toBeTruthy();
  });
});

describe("finishPasskeyRegistration", () => {
  it("ok guarda credencial con nombre recortado a 40 y rp_id, y audita 'huella_registrada'", async () => {
    const u = await nuevoAsistente();
    swa.state.regId = "cred-ok";
    const { challengeId } = await startPasskeyRegistration(u, PASS);
    await finishPasskeyRegistration(u, challengeId, REG_RESPONSE, "x".repeat(50));
    const rows = await sql<{ id: string; name: string; rp_id: string; user_id: string }>(
      "select id, name, rp_id, user_id from webauthn_credentials where id='cred-ok'",
    );
    expect(rows.length).toBe(1);
    expect(rows[0].user_id).toBe(u.id);
    expect(rows[0].rp_id).toBe(RP_ID);
    expect(rows[0].name.length).toBe(40);
    expect(await auditActions(u.id)).toContain("huella_registrada");
  });

  it("el reto es de un solo uso", async () => {
    const u = await nuevoAsistente();
    swa.state.regId = "cred-uso";
    const { challengeId } = await startPasskeyRegistration(u, PASS);
    await finishPasskeyRegistration(u, challengeId, REG_RESPONSE, "a");
    swa.state.regId = "cred-uso-2";
    await expect(finishPasskeyRegistration(u, challengeId, REG_RESPONSE, "b")).rejects.toThrow("venció");
  });

  it("reto vencido falla", async () => {
    const u = await nuevoAsistente();
    const { challengeId } = await startPasskeyRegistration(u, PASS);
    await sql("update webauthn_challenges set expires_at = now() - interval '1 minute' where id=$1", [challengeId]);
    await expect(finishPasskeyRegistration(u, challengeId, REG_RESPONSE, "a")).rejects.toThrow("venció");
  });

  it("reto de OTRO usuario falla", async () => {
    const a = await nuevoAsistente();
    const b = await nuevoAsistente();
    const { challengeId } = await startPasskeyRegistration(a, PASS);
    await expect(finishPasskeyRegistration(b, challengeId, REG_RESPONSE, "a")).rejects.toThrow("venció");
  });

  it("verified:false falla", async () => {
    const u = await nuevoAsistente();
    swa.state.regVerified = false;
    const { challengeId } = await startPasskeyRegistration(u, PASS);
    await expect(finishPasskeyRegistration(u, challengeId, REG_RESPONSE, "a")).rejects.toThrow("No se pudo registrar");
    expect(await countWhere("webauthn_credentials", "user_id=$1", [u.id])).toBe(0);
  });

  it("verificación que lanza excepción falla con mensaje genérico", async () => {
    const u = await nuevoAsistente();
    swa.state.regThrows = true;
    const { challengeId } = await startPasskeyRegistration(u, PASS);
    await expect(finishPasskeyRegistration(u, challengeId, REG_RESPONSE, "a")).rejects.toThrow("No se pudo registrar");
  });

  it("la misma credencial ya registrada falla", async () => {
    const a = await nuevoAsistente();
    const b = await nuevoAsistente();
    await registrar(a, "dup-cred");
    swa.state.regId = "dup-cred";
    const { challengeId } = await startPasskeyRegistration(b, PASS);
    await expect(finishPasskeyRegistration(b, challengeId, REG_RESPONSE, "a")).rejects.toThrow("ya estaba registrado");
  });

  it("máximo 5 equipos: el inicio y el fin lo rechazan al sexto", async () => {
    const u = await nuevoAsistente();
    for (let i = 1; i <= 5; i++) await registrar(u, `max-${i}`);
    expect(await countWhere("webauthn_credentials", "user_id=$1", [u.id])).toBe(5);
    await expect(startPasskeyRegistration(u, PASS)).rejects.toThrow("Ya tiene 5");
    // Reto insertado a mano para llegar a la comprobación de la etapa de fin.
    await sql(
      "insert into webauthn_challenges (id, challenge, purpose, user_id, expires_at) values ('manual-6','reto-manual','registro',$1, now() + interval '5 minutes')",
      [u.id],
    );
    swa.state.regId = "max-6";
    await expect(finishPasskeyRegistration(u, "manual-6", REG_RESPONSE, "a")).rejects.toThrow("Ya tiene 5");
    expect(await countWhere("webauthn_credentials", "id=$1", ["max-6"])).toBe(0);
  });
});

describe("startPasskeyLogin", () => {
  it("crea reto 'ingreso' sin user_id", async () => {
    const { challengeId } = await startPasskeyLogin();
    const rows = await sql<{ purpose: string; user_id: string | null }>("select purpose, user_id from webauthn_challenges where id=$1", [challengeId]);
    expect(rows[0].purpose).toBe("ingreso");
    expect(rows[0].user_id).toBeNull();
  });

  it("con 500 retos pendientes lanza error", async () => {
    await sql(
      "insert into webauthn_challenges (id, challenge, purpose, user_id, expires_at) select 'relleno-'||g, 'x', 'ingreso', null, now() + interval '5 minutes' from generate_series(1,500) g",
    );
    try {
      await expect(startPasskeyLogin()).rejects.toThrow("Demasiados intentos");
    } finally {
      await sql("delete from webauthn_challenges where id like 'relleno-%'");
    }
  });
});

describe("finishPasskeyLogin", () => {
  it("éxito devuelve token, sesión de la duración pedida, actualiza sign_count y last_used_at, audita 'ingreso_huella'", async () => {
    const u = await nuevoAsistente();
    await registrar(u, "login-ok");
    swa.state.authCounter = 7;
    const token = await ingresar("login-ok", await handleOf(u.id), 30);
    expect(Math.abs((await daysLeft(token)) - 30)).toBeLessThan(MARGIN_DAYS);
    const session = await userBySession(token);
    expect(session?.id).toBe(u.id);
    const rows = await sql<{ sign_count: string; last_used_at: string | null }>("select sign_count, last_used_at from webauthn_credentials where id='login-ok'");
    expect(Number(rows[0].sign_count)).toBe(7);
    expect(rows[0].last_used_at).not.toBeNull();
    expect(await auditActions(u.id)).toContain("ingreso_huella");
  });

  it("el reto de ingreso es de un solo uso", async () => {
    const u = await nuevoAsistente();
    await registrar(u, "login-uso");
    const { challengeId } = await startPasskeyLogin();
    const handle = await handleOf(u.id);
    await finishPasskeyLogin(challengeId, authResponse("login-uso", handle), 7);
    await expect(finishPasskeyLogin(challengeId, authResponse("login-uso", handle), 7)).rejects.toThrow("No se pudo verificar");
  });

  it("usuario inactivo falla", async () => {
    const u = await nuevoAsistente();
    await registrar(u, "login-inactivo");
    const handle = await handleOf(u.id);
    await sql("update users set active=false where id=$1", [u.id]);
    await expect(ingresar("login-inactivo", handle)).rejects.toThrow("No se pudo verificar");
  });

  it("credencial inexistente falla", async () => {
    await expect(ingresar("no-existe", "cualquiera")).rejects.toThrow("No se pudo verificar");
  });

  it("userHandle distinto al webauthn_user_id falla", async () => {
    const u = await nuevoAsistente();
    await registrar(u, "login-handle");
    await expect(ingresar("login-handle", "otro-handle")).rejects.toThrow("No se pudo verificar");
    await expect(ingresar("login-handle", undefined)).rejects.toThrow("No se pudo verificar");
  });

  it("rp_id distinto en la fila falla", async () => {
    const u = await nuevoAsistente();
    await registrar(u, "login-rp");
    const handle = await handleOf(u.id);
    await sql("update webauthn_credentials set rp_id='otro.test' where id='login-rp'");
    await expect(ingresar("login-rp", handle)).rejects.toThrow("No se pudo verificar");
  });

  it("contador que retrocede (guardado 5, nuevo 3) falla y audita 'huella_rechazada'", async () => {
    const u = await nuevoAsistente();
    await registrar(u, "login-retro");
    const handle = await handleOf(u.id);
    await sql("update webauthn_credentials set sign_count=5 where id='login-retro'");
    swa.state.authCounter = 3;
    await expect(ingresar("login-retro", handle)).rejects.toThrow("No se pudo verificar");
    expect(await auditActions(u.id)).toContain("huella_rechazada");
    const rows = await sql<{ sign_count: string }>("select sign_count from webauthn_credentials where id='login-retro'");
    expect(Number(rows[0].sign_count)).toBe(5);
  });

  it("guardado 0 y nuevo 0 es aceptado", async () => {
    const u = await nuevoAsistente();
    await registrar(u, "login-cero");
    const handle = await handleOf(u.id);
    swa.state.authCounter = 0;
    const token = await ingresar("login-cero", handle);
    expect(await userBySession(token)).not.toBeNull();
  });

  it("verifyAuthenticationResponse que lanza excepción da error genérico", async () => {
    const u = await nuevoAsistente();
    await registrar(u, "login-throw");
    const handle = await handleOf(u.id);
    swa.state.authThrows = true;
    await expect(ingresar("login-throw", handle)).rejects.toThrow("No se pudo verificar la huella");
  });
});

describe("removePasskey y listPasskeys", () => {
  it("removePasskey borra solo del dueño y listPasskeys devuelve las propias", async () => {
    const a = await nuevoAsistente();
    const b = await nuevoAsistente();
    await registrar(a, "rm-a1");
    await registrar(a, "rm-a2");
    await registrar(b, "rm-b1");

    await expect(removePasskey(b, "rm-a1")).rejects.toThrow("Equipo no encontrado");
    expect(await countWhere("webauthn_credentials", "id=$1", ["rm-a1"])).toBe(1);

    const mine = await listPasskeys(a);
    expect(mine.map((p) => p.id).sort()).toEqual(["rm-a1", "rm-a2"]);

    await removePasskey(a, "rm-a1");
    expect(await countWhere("webauthn_credentials", "id=$1", ["rm-a1"])).toBe(0);
    expect(await auditActions(a.id)).toContain("huella_quitada");
  });
});

describe("borrado de credenciales por cambios de clave", () => {
  it("deactivateUser borra las credenciales del asistente", async () => {
    const a = await nuevoAsistente();
    await insertCred(a.id, `deact-${a.id}`);
    await deactivateUser(dentist, a.id);
    expect(await countWhere("webauthn_credentials", "user_id=$1", [a.id])).toBe(0);
  });

  it("la contraseña temporal borra las credenciales de esa persona", async () => {
    const a = await nuevoAsistente();
    await insertCred(a.id, `setpw-${a.id}`);
    await darClaveTemporal(dentist, a.id);
    expect(await countWhere("webauthn_credentials", "user_id=$1", [a.id])).toBe(0);
  });

  it("recoverAccount borra las credenciales del odontólogo", async () => {
    const d = await nuevoOdontologo();
    const code = await createRecoveryCode(d, PASS);
    await insertCred(d.id, `recup-${d.id}`);
    const username = (await sql<{ username: string }>("select username from users where id=$1", [d.id]))[0].username;
    await recoverAccount(username, code, "nueva-clave-odo-99");
    expect(await countWhere("webauthn_credentials", "user_id=$1", [d.id])).toBe(0);
  });

  it("changePassword borra las credenciales del usuario", async () => {
    const d = await nuevoOdontologo();
    await insertCred(d.id, `chg-${d.id}`);
    await changePassword(d, PASS, "nueva-clave-chg-99", "token-actual");
    expect(await countWhere("webauthn_credentials", "user_id=$1", [d.id])).toBe(0);
  });
});
