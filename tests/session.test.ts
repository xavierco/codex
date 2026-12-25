import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSession, login, REMEMBER_DAYS, SESSION_DAYS, setupClinic } from "@/lib/accounts";
import { sha256 } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";

let root: string;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "odonto-sesion-"));
  process.env.DATA_DIR = path.join(root, "datos");
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  await setupClinic("Consultorio Sesion", "", { fullName: "Dra Sesion", username: "dras", password: "clave-sesion" });
}, 60_000);

afterAll(async () => {
  await closeDb();
  await rm(root, { recursive: true, force: true });
});

/** Días que faltan para que venza la sesión, según la base. */
async function daysLeft(token: string): Promise<number> {
  const rows = await sql<{ secs: number }>("select extract(epoch from (expires_at - now())) as secs from sessions where token_hash=$1", [sha256(token)]);
  expect(rows.length).toBe(1);
  return Number(rows[0].secs) / 86_400;
}

const MARGIN_DAYS = 60 / 86_400;

describe("duración de la sesión", () => {
  it("sin marcar 'recordar' dura 7 días", async () => {
    expect(SESSION_DAYS).toBe(7);
    const token = await login("dras", "clave-sesion");
    expect(Math.abs((await daysLeft(token)) - 7)).toBeLessThan(MARGIN_DAYS);
  });

  it("con 'recordar' dura 30 días", async () => {
    expect(REMEMBER_DAYS).toBe(30);
    const token = await login("dras", "clave-sesion", REMEMBER_DAYS);
    expect(Math.abs((await daysLeft(token)) - 30)).toBeLessThan(MARGIN_DAYS);
  });

  it("rechaza duraciones inválidas", async () => {
    const userId = (await sql<{ id: string }>("select id from users where username='dras'"))[0].id;
    await expect(createSession(userId, 0)).rejects.toThrow("inválida");
    await expect(createSession(userId, 1.5)).rejects.toThrow("inválida");
    await expect(createSession(userId, 365)).rejects.toThrow("inválida");
    await expect(createSession(userId, -3)).rejects.toThrow("inválida");
  });
});
