import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { currentUser } from "./session";
import { temaDeClinica } from "./tema";
import { COOKIE_TEMA, esTema, type Tema } from "./temas";

/** El tema con el que se pinta: el del consultorio de la sesión; sin sesión, el que recuerda el equipo. */
export const temaActual = cache(async (): Promise<Tema> => {
  const user = await currentUser();
  if (user) return temaDeClinica(user.clinicId);
  const recordado = (await cookies()).get(COOKIE_TEMA)?.value;
  return esTema(recordado) ? recordado : "white";
});
