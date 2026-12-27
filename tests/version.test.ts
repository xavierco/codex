import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { FORMATO_VERSION, lineaVersion, versionPublicada } from "@/lib/release";

describe("versión de la app", () => {
  const antes = process.env.DEMO_MODE;
  afterEach(() => { if (antes === undefined) delete process.env.DEMO_MODE; else process.env.DEMO_MODE = antes; });

  it("se lee del archivo VERSION y tiene formato AAAAMMDD-N", () => {
    expect(versionPublicada()).toBe(readFileSync("VERSION", "utf8").trim());
    expect(versionPublicada()).toMatch(FORMATO_VERSION);
    for (const mala of ["0.10.1", "20261327-1", "20261227", "20261227-0"]) expect(mala).not.toMatch(FORMATO_VERSION);
  });

  it("solo el demo lleva el sufijo", () => {
    delete process.env.DEMO_MODE;
    expect(lineaVersion()).toBe(`Citadent · versión ${versionPublicada()}`);
    process.env.DEMO_MODE = "1";
    expect(lineaVersion()).toBe(`Citadent · versión ${versionPublicada()} · Demo`);
  });
});
