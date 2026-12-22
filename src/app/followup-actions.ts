"use server";

import { revalidatePath } from "next/cache";
import type { FormState } from "@/app/actions";
import { User, UserError } from "@/lib/core";
import { addMissedCall, markFollowUp, resolveCall, stopMessages } from "@/lib/followup";
import { requireUser } from "@/lib/session";

async function run(fn: (user: User) => Promise<unknown>, ok = ""): Promise<FormState> {
  const user = await requireUser();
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
  await run((user) => markFollowUp(user, patientId));
}

export async function stopMessagesAction(patientId: string, _: FormState): Promise<FormState> {
  return run((user) => stopMessages(user, patientId));
}

export async function addCallAction(_: FormState, form: FormData): Promise<FormState> {
  const text = (name: string) => String(form.get(name) ?? "");
  return run((user) => addMissedCall(user, { phone: text("phone"), name: text("name"), note: text("note") }), "Anotada.");
}

export async function resolveCallAction(id: string, _: FormState): Promise<FormState> {
  return run((user) => resolveCall(user, id));
}
