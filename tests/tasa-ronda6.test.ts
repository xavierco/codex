import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import { parseBcvXls } from "@/lib/bcv-xls";
import { createCharge } from "@/lib/billing";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { createPatient } from "@/lib/patients";
import { rateFor, rellenarHistoria, saveAutoRate, saveRate, tasaDelDia } from "@/lib/rates";

/** Archivo oficial del BCV, cuarto trimestre de 2026 (2_1_2d26_smc.xls), tal como estaba el 24/12. */
const ARCHIVO = gunzipSync(readFileSync("tests/fixtures/bcv-2026-t4.xls.gz"));
const bcv = async (ruta: string) => {
  if (!ruta.endsWith("2_1_2d26_smc.xls")) throw new Error("404");
  return ARCHIVO;
};
const caido = async () => {
  throw new Error("sin conexión");
};
const AVISO = (dia: string) => `No hay tasa guardada para el ${dia}. El BCV ya publicó la del 28/12: 949,2226.`;

let dentista: User;
let paciente: string;

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  await setupClinic("Consultorio Tasa", "", { fullName: "Dra Tasa", username: "tasa", password: "clave-de-prueba-1" });
  dentista = (await userBySession(await login("tasa", "clave-de-prueba-1")))!;
  paciente = (await createPatient(dentista, { full_name: "Paciente Tasa", id_type: "V", id_number: "7654321" } as never)) as string;
}, 60_000);

/** Como una instalación nueva: solo la publicada para el próximo día hábil. */
beforeEach(async () => {
  await sql("delete from fx_rates");
  await saveAutoRate({ day: "2026-12-28", rate: "949.22260000" });
});

afterAll(async () => {
  await closeDb();
});

describe("tasa del día", () => {
  it.each(["24/12", "25/12", "27/12"])("el %s con solo la del 28: no se usa sola, se ofrece", async (dia) => {
    const fecha = `2026-12-${dia.slice(0, 2)}`;
    expect(await rateFor(dentista, fecha)).toBeNull();
    expect(await tasaDelDia(dentista, fecha)).toEqual({ valor: "", siguiente: "949,2226", aviso: AVISO(dia) });
  });

  it("el propio 28 ya es la vigente", async () => {
    expect(await tasaDelDia(dentista, "2026-12-28")).toEqual({ valor: "949,2226", siguiente: "", aviso: "" });
  });

  it("sin ninguna posterior cercana no ofrece nada", async () => {
    expect(await tasaDelDia(dentista, "2026-11-02")).toEqual({ valor: "", siguiente: "", aviso: "No hay tasa guardada para el 02/11. Escríbala o actualícela en Caja." });
  });

  it("sin tasa no se cobra; al elegir la del 28 queda en la bitácora su fecha valor", async () => {
    const cobro = { patientId: paciente, date: "2026-12-24", items: [{ name: "Limpieza", usd: "30" }] };
    await expect(createCharge(dentista, { ...cobro, rate: "" })).rejects.toThrow(AVISO("24/12"));
    const id = await createCharge(dentista, { ...cobro, rate: "949,2226" });
    expect(await sql("select detail from audit_log where entity_id=$1", [id])).toEqual([{ detail: "tasa 949,2226 fecha valor 2026-12-28" }]);
    const otro = await createCharge(dentista, { ...cobro, rate: "950" });
    expect(await sql("select detail from audit_log where entity_id=$1", [otro])).toEqual([{ detail: "tasa 950,0000 escrita a mano" }]);
  });
});

describe("histórico oficial del BCV", () => {
  it("lee cada día del archivo: fecha valor y venta del dólar", () => {
    const tasas = parseBcvXls(ARCHIVO);
    expect(tasas).toHaveLength(56);
    expect(tasas.slice(0, 3)).toEqual([
      { day: "2026-12-28", rate: "949.22260000" },
      { day: "2026-12-23", rate: "948.96640000" },
      { day: "2026-12-22", rate: "948.46380000" },
    ]);
    expect(() => parseBcvXls(Buffer.from("<html>mantenimiento</html>".repeat(40)))).toThrow();
  });

  it("una instalación nueva queda con la vigente de hoy, la del 23", async () => {
    expect(await rellenarHistoria("2026-12-24", bcv)).toBeGreaterThan(5);
    for (const dia of ["2026-12-24", "2026-12-25", "2026-12-27"]) {
      expect(await rateFor(dentista, dia)).toMatchObject({ rate_date: "2026-12-23", rate: "948.96640000", source: "bcv" });
    }
    expect((await rateFor(dentista, "2026-12-28"))?.rate).toBe("949.22260000");
    expect(await rellenarHistoria("2026-12-24", bcv)).toBe(0); // no duplica
  });

  it("nunca pisa una escrita a mano ni una ya guardada", async () => {
    await saveRate(dentista, "2026-12-23", "1000");
    await saveAutoRate({ day: "2026-12-22", rate: "999.00000000" });
    await rellenarHistoria("2026-12-24", bcv);
    expect(await rateFor(dentista, "2026-12-24")).toMatchObject({ rate: "1000.00000000", source: "manual" });
    expect((await rateFor(dentista, "2026-12-22"))?.rate).toBe("999.00000000");
  });

  it("con el BCV caído no cambia nada y se sigue ofreciendo la publicada", async () => {
    expect(await rellenarHistoria("2026-12-24", caido)).toBe(0);
    expect((await tasaDelDia(dentista, "2026-12-24")).aviso).toBe(AVISO("24/12"));
  });

  it("a comienzos de trimestre lee también el archivo anterior", async () => {
    const pedidos: string[] = [];
    await rellenarHistoria("2027-01-05", async (ruta) => (pedidos.push(ruta.split("/").at(-1)!), bcv(ruta)));
    expect(pedidos).toEqual(["2_1_2d26_smc.xls", "2_1_2a27_smc.xls"]);
  });
});
