import { execFile, spawnSync } from "node:child_process";
import { darClaveTemporal } from "@/lib/email-reset";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activarCuenta, addAssistant, changePassword, createRecoveryCode, deactivateUser, hasRecoveryCode, login, recoverAccount, setupClinic, userBySession,
} from "@/lib/accounts";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";

let root: string;
let dentist: User;
let assistant: User;
let token: string;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "odonto-clave-"));
  process.env.DATA_DIR = path.join(root, "datos");
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  await setupClinic("Consultorio Test", "", { fullName: "Dra Prueba", username: "dra", password: "primera-clave" });
  token = await login("dra", "primera-clave");
  dentist = (await userBySession(token))!;
  await addAssistant(dentist, { fullName: "Asistente Prueba", username: "asis", password: "clave-asistente" });
  await sql("update users set must_change=false where username='asis'"); // ya cambió la inicial
  assistant = (await userBySession(await login("asis", "clave-asistente")))!;
}, 60_000);

afterAll(async () => {
  await closeDb();
  await rm(root, { recursive: true, force: true });
});

describe("cambio de contraseña", () => {
  it("pide la actual y cierra las otras sesiones", async () => {
    const other = await login("dra", "primera-clave");
    await expect(changePassword(dentist, "equivocada", "segunda-clave", token)).rejects.toThrow("actual no es correcta");
    await expect(changePassword(dentist, "primera-clave", "corta", token)).rejects.toThrow("8 caracteres");
    await changePassword(dentist, "primera-clave", "segunda-clave", token);
    expect(await userBySession(token)).not.toBeNull();
    expect(await userBySession(other)).toBeNull();
    await expect(login("dra", "primera-clave")).rejects.toThrow("incorrectos");
    await login("dra", "segunda-clave");
  });

  it("el odontólogo le da una temporal a la asistente, y nadie más puede", async () => {
    const session = await login("asis", "clave-asistente");
    await expect(darClaveTemporal(assistant, dentist.id)).rejects.toThrow("Solo el odontólogo");
    await expect(darClaveTemporal(dentist, dentist.id)).rejects.toThrow("a sí mismo");
    for (let i = 0; i < 5; i++) await expect(login("asis", "mala")).rejects.toThrow("incorrectos");
    await expect(login("asis", "clave-asistente")).rejects.toThrow("Demasiados");
    const { clave } = await darClaveTemporal(dentist, assistant.id);
    expect(await userBySession(session)).toBeNull();
    await expect(login("asis", "clave-asistente")).rejects.toThrow("incorrectos");
    await activarCuenta("asis", clave, "clave-nueva-asis");
    await login("asis", "clave-nueva-asis");
  });
});

describe("código de recuperación", () => {
  it("sirve una sola vez y solo se guarda su huella", async () => {
    await expect(createRecoveryCode(assistant, "clave-nueva-asis")).rejects.toThrow("Solo el odontólogo");
    await expect(createRecoveryCode(dentist, "equivocada")).rejects.toThrow("actual no es correcta");
    expect(await hasRecoveryCode(dentist)).toBe(false);
    const old = await createRecoveryCode(dentist, "segunda-clave");
    const code = await createRecoveryCode(dentist, "segunda-clave");
    expect(code).toMatch(/^([2-9A-HJKMNP-Z]{5}-){3}[2-9A-HJKMNP-Z]{5}$/);
    const [row] = await sql<{ recovery_hash: string }>("select recovery_hash from users where id=$1", [dentist.id]);
    expect(row.recovery_hash).not.toContain(code.replaceAll("-", ""));

    await expect(recoverAccount("dra", old, "tercera-clave")).rejects.toThrow("no son correctos");
    await expect(recoverAccount("asis", code, "tercera-clave")).rejects.toThrow("no son correctos");
    const session = await recoverAccount(" DRA ", code.toLowerCase().replaceAll("-", " "), "tercera-clave");
    expect((await userBySession(session))!.id).toBe(dentist.id);
    expect(await userBySession(token)).toBeNull();
    await login("dra", "tercera-clave");
    await expect(recoverAccount("dra", code, "cuarta-clave")).rejects.toThrow("no son correctos");
    expect(await hasRecoveryCode(dentist)).toBe(false);
  });

  it("frena los intentos de adivinar el código", async () => {
    for (let i = 0; i < 5; i++) await expect(recoverAccount("nadie", "XXXXX", "clave-cualquiera")).rejects.toThrow("no son correctos");
    await expect(recoverAccount("nadie", "XXXXX", "clave-cualquiera")).rejects.toThrow("Demasiados");
  });
});

describe("último recurso desde la computadora", () => {
  const run = (username: string, password: string) =>
    promisify(execFile)(process.execPath, ["scripts/reset-password.mjs", username], {
      env: { ...process.env, NEW_PASSWORD: password, DATABASE_URL: "" },
    });

  it("no toca la base con la app encendida y funciona con ella apagada", async () => {
    await deactivateUser(dentist, assistant.id);
    await closeDb();
    const lock = `${process.env.DATA_DIR}.pid`;
    expect(await readFile(lock, "utf8")).toBe(String(process.pid));
    await expect(run("dra", "clave-de-consola")).rejects.toThrow("La aplicación está encendida");

    await writeFile(lock, String(spawnSync(process.execPath, ["-e", ""]).pid));
    await expect(run("no-existe", "clave-de-consola")).rejects.toThrow("Usuarios: dra (odontologo)");
    await expect(run("dra", "corta")).rejects.toThrow("8 caracteres");
    await run("dra", "clave-de-consola");
    await login("dra", "clave-de-consola");
  }, 90_000);
});
