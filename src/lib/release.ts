import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Formato de versión publicada de Citadent: AAAAMMDD-N. (El identificador de compilación está en ./version.) */
export const FORMATO_VERSION = /^\d{4}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])-[1-9]\d*$/;

/** Fuente única de verdad: el archivo VERSION de la raíz (viaja dentro de la imagen). */
export function versionPublicada(): string {
  return readFileSync(join(process.cwd(), "VERSION"), "utf8").trim();
}

export function lineaVersion(): string {
  return `Citadent · versión ${versionPublicada()}${process.env.DEMO_MODE === "1" ? " · Demo" : ""}`;
}
