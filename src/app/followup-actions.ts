"use server";

import { revalidatePath } from "next/cache";
import type { FormState } from "@/app/actions";
import { User, UserError } from "@/lib/core";
import { addMissedCall, markFollowUp, resolveCall, stopMessages } from "@/lib/followup";
import type { Clave } from "@/lib/permisos";
import { requirePermiso } from "@/lib/guardas";

async function run(clave: Clave, fn: (user: User) => Promise<unknown>, ok = ""): Promise<FormState> {
  const user = await requirePermiso(clave);
  try {
    await fn(user);
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
  revalidatePath("/");
  revalidatePath("/manana");
  revalidatePath("/seguimiento");
  return { ok };
}

export async function markFollowUpAction(patientId: string) {
  await run("markFollowUpAction", (user) => markFollowUp(user, patientId));
}

export async function stopMessagesAction(patientId: string, _: FormState): Promise<FormState> {
  return run("stopMessagesAction", (user) => stopMessages(user, patientId));
}

export async function addCallAction(_: FormState, form: FormData): Promise<FormState> {
  const text = (name: string) => String(form.get(name) ?? "");
  return run("addCallAction", (user) => addMissedCall(user, { phone: text("phone"), name: text("name"), note: text("note") }), "Anotada.");
}

export async function resolveCallAction(id: string, _: FormState): Promise<FormState> {
  return run("resolveCallAction", (user) => resolveCall(user, id));
}
