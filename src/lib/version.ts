import { readFileSync } from "node:fs";

let leida = "";
/** Identifica la compilación que está sirviendo. Sin compilar (desarrollo, pruebas) es «dev». */
export function version(): string {
  if (!leida) {
    try {
      leida = readFileSync(".next/BUILD_ID", "utf8").trim();
    } catch {
      leida = "dev";
    }
  }
  return leida;
}
