"use server";

import { revalidatePath } from "next/cache";
import type { FormState } from "@/app/actions";
import { UserError } from "@/lib/core";
import { requirePermiso } from "@/lib/guardas";
import { waConnect, waDisconnect, waRegenerateQr, waSetAi, waSetEnabled, waSetOptions } from "@/lib/whatsapp/web";

async function respond(fn: () => Promise<string>): Promise<FormState> {
  try {
    const ok = await fn();
    revalidatePath("/", "layout"); // el aviso de desconexión vive en el layout
    return { ok };
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
}

// El consultorio sale siempre del usuario con sesión, nunca del formulario.
export async function waConnectAction(_: FormState, __: FormData): Promise<FormState> {
  const user = await requirePermiso("waConnectAction");
  return respond(() => waConnect(user));
}

export async function waRegenerateAction(_: FormState, __: FormData): Promise<FormState> {
  const user = await requirePermiso("waRegenerateAction");
  return respond(() => waRegenerateQr(user));
}

export async function waDisconnectAction(_: FormState, __: FormData): Promise<FormState> {
  const user = await requirePermiso("waDisconnectAction");
  return respond(() => waDisconnect(user));
}

export async function waToggleAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("waToggleAction");
  return respond(() => waSetEnabled(user, form.get("enabled") === "true"));
}

export async function waAiAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("waAiAction");
  return respond(() => waSetAi(user, {
    enabled: form.get("ai_enabled") === "on",
    knowledge: String(form.get("ai_knowledge_base") ?? ""),
    dailyLimit: String(form.get("ai_daily_limit") ?? ""),
  }));
}

export async function waOptionsAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("waOptionsAction");
  return respond(() => waSetOptions(user, {
    usePolls: form.get("use_polls") === "on",
    alertEmail: String(form.get("alert_email") ?? ""),
  }));
}
