"use server";

import { revalidatePath } from "next/cache";
import type { FormState } from "@/app/actions";
import { UserError } from "@/lib/core";
import type { ReminderKind } from "@/lib/messages";
import { allowWhatsapp, markSent } from "@/lib/reminders";
import { saveHours } from "@/lib/schedule";
import { requireUser } from "@/lib/session";

/** Las pantallas que muestran envíos o permisos. */
function refresh() {
  revalidatePath("/");
  revalidatePath("/manana");
  revalidatePath("/citas/[id]", "page");
}

export async function markSentAction(appointmentId: string, kind: ReminderKind) {
  const user = await requireUser();
  try {
    await markSent(user, appointmentId, kind);
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
  }
  refresh();
}

export async function allowWhatsappAction(patientId: string, _: FormState): Promise<FormState> {
  const user = await requireUser();
  try {
    await allowWhatsapp(user, patientId);
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
  refresh();
  return {};
}

export async function hoursAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  try {
    await saveHours(user, {
      days: form.getAll("days").map(Number),
      from: String(form.get("from") ?? ""),
      to: String(form.get("to") ?? ""),
      breakFrom: String(form.get("break_from") ?? ""),
      breakTo: String(form.get("break_to") ?? ""),
    });
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
  revalidatePath("/ajustes");
  return { ok: "Horario guardado." };
}
