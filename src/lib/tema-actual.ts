import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { currentUser } from "./session";
import { temaDeClinica } from "./tema";
import { COOKIE_MODO, COOKIE_TEMA, esTema, type Tema, temaConModo } from "./temas";

/** El tema con el que se pinta: el del consultorio de la sesión (sin sesión, el que recuerda el equipo) y encima el claro u oscuro de este equipo. */
export const temaActual = cache(async (): Promise<Tema> => {
  const user = await currentUser();
  const store = await cookies();
  const recordado = store.get(COOKIE_TEMA)?.value;
  const base = user ? await temaDeClinica(user.clinicId) : esTema(recordado) ? recordado : "white";
  return temaConModo(base, store.get(COOKIE_MODO)?.value);
});
