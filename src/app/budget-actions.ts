"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/app/actions";
import { addItem, addStage, archiveBudget, assignItem, createBudget, moveStage, removeItem, updateStage } from "@/lib/budgets";
import { type User, UserError } from "@/lib/core";
import { requirePermiso } from "@/lib/guardas";
import type { Clave } from "@/lib/permisos";

const text = (form: FormData, name: string) => String(form.get(name) ?? "");
const ruta = (patientId: string, budgetId: string) => `/pacientes/${patientId}/presupuestos/${budgetId}`;

async function run(clave: Clave, path: string, fn: (user: User) => Promise<unknown>, ok = ""): Promise<FormState> {
  const user = await requirePermiso(clave);
  try {
    await fn(user);
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
  revalidatePath(path);
  return { ok };
}

export async function createBudgetAction(patientId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("createBudgetAction");
  let id: string;
  try {
    id = await createBudget(user, patientId, text(form, "title"));
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
  redirect(ruta(patientId, id));
}

export async function addBudgetItemAction(patientId: string, budgetId: string, _: FormState, form: FormData): Promise<FormState> {
  return run("addBudgetItemAction", ruta(patientId, budgetId), (user) => addItem(user, budgetId, { name: text(form, "name"), usd: text(form, "usd"), stageId: text(form, "stage_id") }), "Agregado.");
}

export async function removeBudgetItemAction(patientId: string, budgetId: string, itemId: string, _: FormState): Promise<FormState> {
  return run("removeBudgetItemAction", ruta(patientId, budgetId), (user) => removeItem(user, budgetId, itemId));
}

export async function assignBudgetItemAction(patientId: string, budgetId: string, itemId: string, _: FormState, form: FormData): Promise<FormState> {
  return run("assignBudgetItemAction", ruta(patientId, budgetId), (user) => assignItem(user, budgetId, itemId, text(form, "stage_id")));
}

export async function addStageAction(patientId: string, budgetId: string, _: FormState, form: FormData): Promise<FormState> {
  return run("addStageAction", ruta(patientId, budgetId), (user) => addStage(user, budgetId, text(form, "name")), "Etapa agregada.");
}

export async function updateStageAction(patientId: string, budgetId: string, stageId: string, _: FormState, form: FormData): Promise<FormState> {
  const value = (name: string) => (form.has(name) ? text(form, name) : undefined);
  return run("updateStageAction", ruta(patientId, budgetId), (user) => updateStage(user, budgetId, stageId, { name: value("name"), status: value("status") }), "Guardado.");
}

export async function moveStageAction(patientId: string, budgetId: string, stageId: string, step: -1 | 1, _: FormState): Promise<FormState> {
  return run("moveStageAction", ruta(patientId, budgetId), (user) => moveStage(user, budgetId, stageId, step));
}

export async function archiveBudgetAction(patientId: string, budgetId: string, _: FormState): Promise<FormState> {
  const state = await run("archiveBudgetAction", `/pacientes/${patientId}/presupuestos`, (user) => archiveBudget(user, budgetId));
  if (state.error) return state;
  redirect(`/pacientes/${patientId}/presupuestos`);
}
