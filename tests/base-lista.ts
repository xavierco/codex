/** Toda base nueva de las pruebas, en memoria o en carpeta, sale de la vacía de base-vacia.ts: sin initdb. */
import { PGlite } from "@electric-sql/pglite";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const marca = globalThis as unknown as { __baseLista?: boolean };
if (!marca.__baseLista) {
  marca.__baseLista = true;
  const vacia = new Blob([readFileSync(process.env.PGLITE_VACIA!)]);
  const crear = PGlite.create.bind(PGlite) as (...args: unknown[]) => Promise<unknown>;
  PGlite.create = ((carpeta?: unknown, opciones?: unknown) => {
    if (opciones !== undefined || (typeof carpeta !== "string" && carpeta !== undefined)) return crear(carpeta, opciones);
    if (carpeta === undefined) return crear({ loadDataDir: vacia });
    return existsSync(path.join(carpeta, "PG_VERSION")) ? crear(carpeta) : crear(carpeta, { loadDataDir: vacia });
  }) as typeof PGlite.create;
}
