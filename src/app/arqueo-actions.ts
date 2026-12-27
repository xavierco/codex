"use server";

import { revalidatePath } from "next/cache";
import type { FormState } from "@/app/actions";
import { cerrarCaja } from "@/lib/arqueo";
import { UserError } from "@/lib/core";
import { requirePermiso } from "@/lib/guardas";
import { METHODS } from "@/lib/money";

export async function cerrarCajaAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("cerrarCajaAction");
  const text = (name: string) => String(form.get(name) ?? "");
  try {
    await cerrarCaja(user, {
      day: text("dia"),
      branchId: text("sede"),
      counted: Object.fromEntries(METHODS.map((m) => [m.key, text(`contado_${m.key}`)])),
      notes: text("notas"),
    }, text("op_key") || undefined);
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
  revalidatePath("/caja/arqueo");
  return { ok: "Cierre guardado." };
}
