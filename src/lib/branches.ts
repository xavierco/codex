/** Sedes (sucursales) del consultorio. Todo va filtrado por clinic_id. */
import { audit, newId, type User, UserError } from "./core";
import { type Query, sql, transaction } from "./db";
import { requireAdmin } from "./permisos";

export type Branch = {
  id: string; name: string; address: string; phone: string;
  is_default: boolean; is_active: boolean; sort_order: number;
};
export type BranchInput = Partial<Pick<Branch, "name" | "address" | "phone" | "is_default" | "is_active" | "sort_order">>;

const COLUMNS = "id, name, address, phone, is_default, is_active, sort_order";
const ORDER = "order by is_default desc, sort_order asc, name asc, id";

export function listBranches(user: Pick<User, "clinicId">): Promise<Branch[]> {
  return sql<Branch>(`select ${COLUMNS} from clinic_branches where clinic_id=$1 ${ORDER}`, [user.clinicId]);
}

export async function activeBranches(user: Pick<User, "clinicId">): Promise<Branch[]> {
  return (await listBranches(user)).filter((b) => b.is_active);
}

function text(value: unknown, max: number, field: string): string {
  if (typeof value !== "string") throw new UserError(`${field} no es válido.`);
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length > max) throw new UserError(`${field} admite hasta ${max} caracteres.`);
  return clean;
}

/** Valida solo lo que viene: sirve para crear y para editar. */
function parse(input: BranchInput): BranchInput {
  const out: BranchInput = {};
  if (input.name !== undefined) {
    out.name = text(input.name, 80, "El nombre de la sede");
    if (!out.name) throw new UserError("Escriba el nombre de la sede.");
  }
  if (input.address !== undefined) out.address = text(input.address, 200, "La dirección");
  if (input.phone !== undefined) out.phone = text(input.phone, 40, "El teléfono");
  for (const key of ["is_default", "is_active"] as const) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== "boolean") throw new UserError("Valor no válido.");
    out[key] = input[key];
  }
  if (input.sort_order !== undefined) {
    if (!Number.isInteger(input.sort_order) || input.sort_order < 0 || input.sort_order > 9999) throw new UserError("El orden debe ser un número entre 0 y 9999.");
    out.sort_order = input.sort_order;
  }
  return out;
}

/** El mismo candado de la agenda: dos cambios a la vez no dejan dos sedes principales. */
const lock = (query: Query, user: User) => query("select pg_advisory_xact_lock(hashtext($1))", [user.clinicId]);

async function own(query: Query, user: User, id: string): Promise<Branch> {
  const [row] = await query<Branch>(`select ${COLUMNS} from clinic_branches where id=$1 and clinic_id=$2`, [id, user.clinicId]);
  if (!row) throw new UserError("Sede no encontrada.");
  return row;
}

const clearDefault = (query: Query, user: User, keep: string) =>
  query("update clinic_branches set is_default=false, updated_at=now() where clinic_id=$1 and id<>$2 and is_default", [user.clinicId, keep]);

/** Con alguna sede activa hay siempre una principal, y solo entre las activas. `avoid`: la que se acaba de quitar. */
async function ensureDefault(query: Query, user: User, avoid = "") {
  await query("update clinic_branches set is_default=false, updated_at=now() where clinic_id=$1 and is_default and not is_active", [user.clinicId]);
  if ((await query("select 1 from clinic_branches where clinic_id=$1 and is_default", [user.clinicId])).length) return;
  await query(
    `update clinic_branches set is_default=true, updated_at=now() where id = (
       select id from clinic_branches where clinic_id=$1 and is_active order by (id=$2), sort_order, name, id limit 1)`,
    [user.clinicId, avoid],
  );
}

export function createBranch(user: User, input: BranchInput): Promise<Branch> {
  requireAdmin(user);
  const data = parse({ ...input, name: input.name ?? "" });
  return transaction(async (query) => {
    await lock(query, user);
    const first = !(await query("select 1 from clinic_branches where clinic_id=$1", [user.clinicId])).length;
    const active = data.is_active ?? true;
    if (data.is_default && !active) throw new UserError("Una sede desactivada no puede ser la principal.");
    const isDefault = active && (first || !!data.is_default);
    const id = newId("sede");
    if (isDefault) await clearDefault(query, user, id);
    await query(
      `insert into clinic_branches (id, clinic_id, name, address, phone, is_default, is_active, sort_order) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, user.clinicId, data.name, data.address ?? "", data.phone ?? "", isDefault, active, data.sort_order ?? 0],
    );
    await ensureDefault(query, user);
    await audit(query, user, "sede_creada", "branch", id);
    return own(query, user, id);
  });
}

export function updateBranch(user: User, id: string, input: BranchInput): Promise<Branch> {
  requireAdmin(user);
  const data = parse(input);
  return transaction(async (query) => {
    await lock(query, user);
    const current = await own(query, user, id);
    const next = { ...current, ...data };
    if (data.is_default && !next.is_active) throw new UserError("Una sede desactivada no puede ser la principal.");
    if (!next.is_active) next.is_default = false;
    if (next.is_default) await clearDefault(query, user, id);
    await query(
      `update clinic_branches set name=$3, address=$4, phone=$5, is_default=$6, is_active=$7, sort_order=$8, updated_at=now() where id=$1 and clinic_id=$2`,
      [id, user.clinicId, next.name, next.address, next.phone, next.is_default, next.is_active, next.sort_order],
    );
    await ensureDefault(query, user, current.is_default && !next.is_default ? id : "");
    await audit(query, user, "sede_editada", "branch", id);
    return own(query, user, id);
  });
}

/** Con citas, cobros o cierres solo se desactiva, para que conserven su sede; sin nada de eso se elimina. */
export function removeBranch(user: User, id: string): Promise<"desactivada" | "eliminada"> {
  requireAdmin(user);
  return transaction(async (query) => {
    await lock(query, user);
    await own(query, user, id);
    const used = (await query(
      `select 1 from appointments where clinic_id=$1 and branch_id=$2
       union all select 1 from payments where clinic_id=$1 and branch_id=$2
       union all select 1 from cash_closings where clinic_id=$1 and branch_id=$2 limit 1`, [user.clinicId, id])).length > 0;
    if (used) await query("update clinic_branches set is_active=false, is_default=false, updated_at=now() where id=$1 and clinic_id=$2", [id, user.clinicId]);
    else await query("delete from clinic_branches where id=$1 and clinic_id=$2", [id, user.clinicId]);
    await ensureDefault(query, user);
    const result = used ? "desactivada" : "eliminada";
    await audit(query, user, `sede_${result}`, "branch", id);
    return result;
  });
}

/**
 * La sede con la que se guarda una cita. `wanted` sin definir: el formulario no preguntó.
 * `current`: la que ya tenía la cita que se reprograma; se puede conservar aunque esté desactivada.
 */
export async function branchFor(query: Query, user: User, wanted: string | undefined, current?: string | null): Promise<string | null> {
  if (wanted === undefined && current !== undefined && current !== null) return current;
  if (wanted) {
    if (wanted === current) return wanted;
    const found = await query("select 1 from clinic_branches where id=$1 and clinic_id=$2 and is_active", [wanted, user.clinicId]);
    if (!found.length) throw new UserError("La sede elegida no está disponible.");
    return wanted;
  }
  const active = await query<{ id: string }>("select id from clinic_branches where clinic_id=$1 and is_active limit 2", [user.clinicId]);
  return active.length === 1 ? active[0].id : null;
}
