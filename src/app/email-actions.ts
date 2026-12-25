"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { UserError } from "@/lib/core";
import { confirmarCorreo, pedirCodigoActual, pedirConfirmacion, restablecerConCodigo, RESPUESTA_GENERICA, solicitarRestablecimiento } from "@/lib/email-reset";
import { requirePermiso } from "@/lib/guardas";
import { forgetDevice, postponeEmail, setSessionCookie } from "@/lib/session";
import { ipDeVisitante } from "@/lib/support/ip";
import type { FormState } from "@/app/actions";

const text = (form: FormData, name: string) => String(form.get(name) ?? "");
const ip = async () => ipDeVisitante(await headers());

/** Muestra los errores esperados en el formulario; lo inesperado sigue su curso. */
async function attempt<T>(fn: () => Promise<T>): Promise<{ value: T; error?: undefined } | { error: string }> {
  try {
    return { value: await fn() };
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
}

export async function requestResetAction(_: FormState, form: FormData): Promise<FormState> {
  const result = await attempt(async () => solicitarRestablecimiento(text(form, "email"), await ip()));
  if (result.error !== undefined) return result;
  after(result.value);
  return { ok: RESPUESTA_GENERICA };
}

export async function resetByEmailAction(_: FormState, form: FormData): Promise<FormState> {
  const result = await attempt(async () => {
    if (text(form, "password") !== text(form, "password2")) throw new UserError("Las contraseñas no coinciden.");
    return restablecerConCodigo(text(form, "email"), text(form, "code"), text(form, "password"), await ip());
  });
  if (result.error !== undefined) return result;
  await setSessionCookie(result.value);
  redirect("/");
}

export async function emailRequestAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("emailRequestAction");
  const result = await attempt(async () => pedirConfirmacion(user, text(form, "email"), text(form, "current"), await ip(), text(form, "current_code")));
  revalidatePath("/ajustes");
  return result.error !== undefined ? result : { ok: "Le enviamos un código. Escríbalo abajo para confirmar." };
}

export async function emailCurrentCodeAction(): Promise<FormState> {
  const user = await requirePermiso("emailCurrentCodeAction");
  const result = await attempt(async () => pedirCodigoActual(user, await ip()));
  return result.error !== undefined ? result : { ok: "Enviamos un código a tu correo actual." };
}

export async function emailConfirmAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("emailConfirmAction");
  const result = await attempt(async () => confirmarCorreo(user, text(form, "code"), await ip()));
  revalidatePath("/", "layout");
  return result.error !== undefined ? result : { ok: "Correo confirmado." };
}

/** «No es mi cuenta»: el equipo olvida a quién había visto. Solo toca la cookie de quien pulsa. */
export async function forgetDeviceAction() {
  await forgetDevice();
}

/** «Ahora no» del aviso de correo. */
export async function postponeEmailAction() {
  await requirePermiso("postponeEmailAction");
  await postponeEmail();
  revalidatePath("/");
}
