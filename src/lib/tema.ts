import { audit, type User, UserError } from "./core";
import { sql } from "./db";
import { requireAdmin } from "./permisos";
import { esTema, type Tema } from "./temas";

export async function temaDeClinica(clinicId: string): Promise<Tema> {
  const [c] = await sql<{ theme: string | null }>("select theme from clinics where id = $1", [clinicId]);
  return esTema(c?.theme) ? c.theme : "white";
}

/** Es del consultorio. «White» se guarda vacío. */
export async function guardarTema(user: User, valor: string): Promise<Tema> {
  requireAdmin(user);
  if (!esTema(valor)) throw new UserError("Elija un tema de la lista.");
  await sql("update clinics set theme = $2 where id = $1", [user.clinicId, valor === "white" ? null : valor]);
  await audit(sql, user, "tema_guardado", "clinic", user.clinicId, valor);
  return valor;
}
