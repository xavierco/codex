/** Lo común de las rutas /api/clinic/branches. */
import { UserError } from "./core";
import type { BranchInput } from "./branches";
import { error } from "./support/http";

/** Solo los campos conocidos: lo demás que venga en el cuerpo se ignora. */
export function branchInput(body: Record<string, unknown>): BranchInput {
  const keys = ["name", "address", "phone", "is_default", "is_active", "sort_order"] as const;
  return Object.fromEntries(keys.filter((k) => body[k] !== undefined).map((k) => [k, body[k]])) as BranchInput;
}

export async function branchResponse(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof UserError) return error(e.message, e.message === "Sede no encontrada." ? 404 : 400);
    throw e;
  }
}
