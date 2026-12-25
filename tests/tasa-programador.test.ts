import { EventEmitter } from "node:events";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** El BCV de mentira: cuenta las consultas y puede fallar o quedarse sin responder. Nada sale a la red. */
const bcv = vi.hoisted(() => ({ portada: 0, historico: 0, tasa: "949,22260000", dia: "2026-12-28", modo: "bien" as "bien" | "falla" | "cuelga", colgadas: [] as (() => void)[] }));
vi.mock("node:https", () => ({
  default: {
    get: (url: string, _: unknown, responder: (r: unknown) => void) => {
      const request = Object.assign(new EventEmitter(), { destroy: () => {} });
      const portada = url === "https://www.bcv.org.ve/";
      if (portada) bcv.portada++;
      else bcv.historico++;
      const contestar = () => {
        const response = Object.assign(new EventEmitter(), { statusCode: portada ? 200 : 404, resume: () => {} });
        responder(response);
        if (!portada) return;
        response.emit("data", Buffer.from(`<div id="dolar"><strong> ${bcv.tasa} </strong></div> Fecha Valor: <span content="${bcv.dia}T00:00:00-04:00">`));
        response.emit("end");
      };
      if (bcv.modo === "cuelga") bcv.colgadas.push(contestar);
      else process.nextTick(() => (bcv.modo === "falla" ? request.emit("error", new Error("sin conexión")) : contestar()));
      return request;
    },
  },
}));

import { setupClinic, userBySession, createSession } from "@/lib/accounts";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { saveRate, startRateScheduler } from "@/lib/rates";

const MIN = 60_000;
const real = setTimeout;
/** La base y el BCV de mentira responden fuera del reloj falso: se les da tiempo real para terminar. */
const asentar = () => new Promise((r) => real(r, 250));
const pasar = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await asentar();
};
const tasas = () => sql<{ rate: string; source: string }>("select rate::text as rate, source from fx_rates order by rate_date");
let dentista: User;

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  const id = await setupClinic("Consultorio Reloj", "", { fullName: "Dra. Reloj", username: "reloj", password: "clave-larga-1" });
  dentista = (await userBySession(await createSession(id)))!;
}, 60_000);

beforeEach(async () => {
  await sql("delete from fx_rates");
  Object.assign(bcv, { portada: 0, historico: 0, tasa: "949,22260000", dia: "2026-12-28", modo: "bien", colgadas: [] });
  delete (globalThis as { __odontoRateTimer?: boolean }).__odontoRateTimer;
  vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "Date"], now: new Date("2026-12-25T10:00:00Z") });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await closeDb();
});

describe("programador de la tasa", () => {
  it("portada al arrancar y cada 30 minutos; histórico al arrancar y como mucho cada 3 horas", async () => {
    startRateScheduler();
    startRateScheduler(); // llamarlo dos veces no duplica
    await pasar(4_000);
    expect(bcv.portada).toBe(0);
    await pasar(1_000);
    expect([bcv.portada, bcv.historico]).toEqual([1, 1]);
    await pasar(29 * MIN);
    expect(bcv.portada).toBe(1);
    await pasar(1 * MIN);
    expect([bcv.portada, bcv.historico]).toEqual([2, 1]);
    for (let i = 0; i < 4; i++) await pasar(30 * MIN); // 2 h 30: seis consultas, un solo histórico
    expect([bcv.portada, bcv.historico]).toEqual([6, 1]);
    await pasar(30 * MIN); // 3 h: toca otra vez
    expect([bcv.portada, bcv.historico]).toEqual([7, 2]);
    expect(await tasas()).toEqual([{ rate: "949.22260000", source: "bcv" }]);
  });

  it("un fallo solo queda en el registro y la siguiente vuelta lo vuelve a intentar", async () => {
    bcv.modo = "falla";
    startRateScheduler();
    await pasar(5_000);
    expect([bcv.portada, (await tasas()).length]).toEqual([1, 0]);
    expect(console.error).toHaveBeenCalledWith("No se pudo actualizar la tasa del BCV:", expect.any(Error));
    await pasar(30 * MIN);
    bcv.modo = "bien";
    await pasar(30 * MIN);
    expect([bcv.portada, (await tasas()).length]).toEqual([3, 1]);
  });

  it("dos consultas no se solapan", async () => {
    bcv.modo = "cuelga";
    startRateScheduler();
    await pasar(5_000);
    await pasar(30 * MIN);
    await pasar(30 * MIN);
    expect(bcv.portada).toBe(1);
    bcv.modo = "bien";
    bcv.colgadas.shift()!();
    await asentar();
    await pasar(30 * MIN);
    expect(bcv.portada).toBe(2);
  });

  it("no pisa una tasa escrita a mano", async () => {
    await saveRate(dentista, "2026-12-28", "950");
    startRateScheduler();
    await pasar(5_000);
    await pasar(30 * MIN);
    expect(bcv.portada).toBe(2);
    expect(await tasas()).toEqual([{ rate: "950.00000000", source: "manual" }]);
  });
});
