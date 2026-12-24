/** Los guardas de páginas, acciones y API. Quién puede qué está en permisos.ts. */
import { redirect } from "next/navigation";
import type { User } from "./core";
import { type Clave, puede } from "./permisos";
import { currentUser, requireUser } from "./session";

/** Página o acción: exige sesión y que el perfil pueda. */
export async function requirePermiso(clave: Clave): Promise<User> {
  const user = await requireUser();
  if (!puede(user, clave)) redirect("/pacientes");
  return user;
}

/** API: responde 401 o 403 en vez de redirigir. */
export async function apiPermiso(clave: Clave): Promise<User | Response> {
  const user = await currentUser();
  if (!user) return new Response("No autorizado", { status: 401 });
  if (!puede(user, clave)) return new Response("No permitido", { status: 403 });
  return user;
}
