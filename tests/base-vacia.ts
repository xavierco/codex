/**
 * Crear una base PGlite nueva (initdb) cuesta 1,5 a 3 s en el servidor; las pruebas que abrían dos dentro de su
 * límite de 5 s fallaban a ratos. Se crea una vacía por corrida y las demás se cargan de ella (~0,4 s).
 */
import { PGlite } from "@electric-sql/pglite";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export default async function () {
  const db = await PGlite.create();
  const archivo = path.join(tmpdir(), `pglite-vacia-${process.pid}.tar`);
  await writeFile(archivo, Buffer.from(await (await db.dumpDataDir("none")).arrayBuffer()));
  await db.close();
  process.env.PGLITE_VACIA = archivo;
  return () => rm(archivo, { force: true });
}
