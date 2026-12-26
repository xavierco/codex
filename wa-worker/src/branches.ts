// Sedes del consultorio (migración 036). Siempre filtradas por clinic_id.
import type { Q } from "./reschedule.js";

export type Branch = { id: string; name: string; address: string };

export const listActiveBranches = (q: Q, clinicId: string) => q<Branch>(
  "select id, name, address from clinic_branches where clinic_id=$1 and is_active order by is_default desc, sort_order, name, id", [clinicId]);
