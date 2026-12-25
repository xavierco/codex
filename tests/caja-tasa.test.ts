import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sesion = vi.hoisted(() => ({ token: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "odonto_sesion" && sesion.token ? { value: sesion.token } : undefined), set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRIGE ${u}`); }, notFound: () => { throw new Error("NO EXISTE"); }, useRouter: () => ({ refresh: () => {} }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import CashPage from "@/app/(app)/caja/page";
import { createSession, setupClinic, userBySession } from "@/lib/accounts";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { saveAutoRate, saveRate } from "@/lib/rates";

const AUTOMATICA = "Se actualiza sola todos los días con la tasa oficial del BCV.";
let dentista: User;
const caja = async () => renderToStaticMarkup(createElement(Fragment, null, await CashPage({ searchParams: Promise.resolve({}) })));

beforeAll(async () => {
  // Viernes 25 de diciembre: la siguiente fecha valor del BCV es el lunes 28.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-25T14:00:00Z") });
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  const id = await setupClinic("Consultorio Caja", "", { fullName: "Dra. Caja", username: "caja", password: "clave-larga-1" });
  sesion.token = await createSession(id);
  dentista = (await userBySession(sesion.token))!;
}, 60_000);

afterAll(async () => {
  vi.useRealTimers();
  await closeDb();
});

beforeEach(async () => {
  await sql("delete from fx_rates");
  await saveAutoRate({ day: "2026-12-24", rate: "948.96640000" });
});

describe("tarjeta de la tasa en Caja", () => {
  it("sin próxima publicada: dice que se actualiza sola y el botón es «Actualizar ahora»", async () => {
    const h = await caja();
    expect(h).toContain("948,9664");
    expect(h).toContain(AUTOMATICA);
    expect(h).toContain(">Actualizar ahora</button>");
    expect(h).not.toContain("Traer del BCV");
    expect(h).not.toContain("Próxima:");
  });

  it("con próxima del BCV: valor y día", async () => {
    await saveAutoRate({ day: "2026-12-28", rate: "949.22260000" });
    expect(await caja()).toContain("<p>Próxima: 949,2226 desde el lunes 28/12</p>");
  });

  it("con próxima escrita a mano: lo dice", async () => {
    await saveRate(dentista, "2026-12-28", "950");
    expect(await caja()).toContain("<p>Próxima: 950,0000 desde el lunes 28/12 · a mano</p>");
  });
});
