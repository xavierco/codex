"use server";

import { revalidatePath } from "next/cache";
import { UserError } from "@/lib/core";
import { requirePermiso } from "@/lib/guardas";
import { requireAdmin } from "@/lib/permisos";
import { cuantos, Fila, MAX_PRECIOS } from "@/lib/precios";
import { guardarPrecios, Hoja, Importacion, leerLibro } from "@/lib/precios-io";
import { readUpload } from "@/lib/upload";

export type LeerState = { error?: string; libro?: { hojas: Hoja[]; nonce: number } };
export type GuardarState = { error?: string; hecho?: string };

const MAX_DATOS = 5 * 1024 * 1024;
// Nunca se muestra ni se registra el contenido del archivo: solo este mensaje genérico.
const GENERICO = "No pude procesar el archivo. Revíselo e inténtelo de nuevo.";
const mensaje = (error: unknown) => (error instanceof UserError ? error.message : GENERICO);

/** Paso 1: lee el archivo. No escribe nada. */
export async function leerPreciosAction(_: LeerState, form: FormData): Promise<LeerState> {
  const user = await requirePermiso("leerPreciosAction");
  try {
    requireAdmin(user);
    const { xlsx, bytes } = await readUpload(form);
    return { libro: { hojas: leerLibro(bytes, xlsx), nonce: Date.now() } };
  } catch (error) {
    return { error: mensaje(error) };
  }
}

function leerDatos(value: FormDataEntryValue | null): Importacion {
  const invalido = () => new UserError("Los datos de la vista previa no son válidos. Vuelva a revisar el archivo.");
  if (typeof value !== "string" || value.length > MAX_DATOS) throw invalido();
  let datos: Partial<Record<keyof Importacion, unknown>>;
  try {
    datos = JSON.parse(value) ?? {};
  } catch {
    throw invalido();
  }
  const { filas, elegidos, textos, enDolares } = datos;
  if (!Array.isArray(filas) || filas.length > MAX_PRECIOS || !Array.isArray(textos) || !elegidos || typeof elegidos !== "object") throw invalido();
  return {
    filas: filas.map((item: unknown): Fila => {
      const { line, nombre, precio } = (item ?? {}) as Partial<Fila>;
      if (!Number.isInteger(line) || typeof nombre !== "string" || typeof precio !== "string") throw invalido();
      return { line: line!, nombre: nombre.slice(0, 200), precio: precio.slice(0, 200) };
    }),
    elegidos: Object.fromEntries(Object.entries(elegidos).filter(([, v]) => Number.isInteger(v))) as Record<string, number>,
    textos: textos.filter((t): t is string => typeof t === "string"),
    enDolares: enDolares === true,
  };
}

/** Paso 2: vuelve a validar todo en el servidor y guarda los nuevos y los cambios de precio. */
export async function guardarPreciosAction(_: GuardarState, form: FormData): Promise<GuardarState> {
  const user = await requirePermiso("guardarPreciosAction");
  try {
    requireAdmin(user);
    const r = await guardarPrecios(user, leerDatos(form.get("datos")));
    revalidatePath("/ajustes");
    return {
      hecho: [
        cuantos(r.agregados, "agregado", "agregados"),
        cuantos(r.actualizados, "actualizado", "actualizados"),
        cuantos(r.sinGuardar, "fila sin guardar", "filas sin guardar"),
      ].join(", "),
    };
  } catch (error) {
    return { error: mensaje(error) };
  }
}
