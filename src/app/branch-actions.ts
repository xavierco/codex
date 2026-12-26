"use server";

import { revalidatePath } from "next/cache";
import { createBranch, updateBranch } from "@/lib/branches";
import { UserError } from "@/lib/core";
import { requirePermiso } from "@/lib/guardas";
import type { FormState } from "./actions";

const text = (form: FormData, name: string) => String(form.get(name) ?? "");
const fields = (form: FormData) => ({ name: text(form, "name"), address: text(form, "address"), phone: text(form, "phone") });

async function save(fn: () => Promise<unknown>, ok: string): Promise<FormState> {
  try {
    await fn();
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
  revalidatePath("/ajustes");
  revalidatePath("/");
  return { ok };
}

export async function addBranchAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("addBranchAction");
  return save(async () => createBranch(user, { ...fields(form), is_default: form.get("is_default") === "on" }), "Sede agregada.");
}

export async function updateBranchAction(id: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("updateBranchAction");
  return save(async () => updateBranch(user, id, fields(form)), "Guardado.");
}

export async function defaultBranchAction(id: string, _: FormState): Promise<FormState> {
  const user = await requirePermiso("defaultBranchAction");
  return save(async () => updateBranch(user, id, { is_default: true }), "Quedó como sede principal.");
}

export async function branchActiveAction(id: string, active: boolean, _: FormState): Promise<FormState> {
  const user = await requirePermiso("branchActiveAction");
  return save(async () => updateBranch(user, id, { is_active: active }), active ? "Sede activada." : "Sede desactivada.");
}
