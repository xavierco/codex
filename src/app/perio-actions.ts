"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { UserError } from "@/lib/core";
import type { Cambio } from "@/lib/perio";
import { abrirRevision, anotar, cerrar, descartar, Guardado, guardar, guardarPreferencias } from "@/lib/perio-db";
import { requirePermiso } from "@/lib/guardas";
import type { FormState } from "./actions";

/** Muestra los errores esperados; lo inesperado sigue su curso. */
async function intentar<T>(fn: () => Promise<T>): Promise<{ valor: T; error?: undefined } | { error: string }> {
  try {
    return { valor: await fn() };
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
}

const base = (patientId: string) => `/pacientes/${patientId}/periodontograma`;

export async function abrirPerioAction(patientId: string, _: FormState): Promise<FormState> {
  const user = await requirePermiso("abrirPerioAction");
  const r = await intentar(() => abrirRevision(user, patientId));
  if (r.error !== undefined) return r;
  redirect(`${base(patientId)}/${r.valor}`);
}

export async function guardarPerioAction(patientId: string, examId: string, cambios: Cambio[]): Promise<Guardado | { error: string }> {
  const user = await requirePermiso("guardarPerioAction");
  const r = await intentar(() => guardar(user, patientId, examId, cambios));
  return r.error !== undefined ? r : r.valor;
}

export async function cerrarPerioAction(patientId: string, examId: string, version: number, medico?: string): Promise<FormState> {
  const user = await requirePermiso("cerrarPerioAction");
  const r = await intentar(() => cerrar(user, patientId, examId, version, medico));
  if (r.error !== undefined) return r;
  revalidatePath(base(patientId), "layout");
  return {};
}

export async function descartarPerioAction(patientId: string, examId: string, _: FormState): Promise<FormState> {
  const user = await requirePermiso("descartarPerioAction");
  const r = await intentar(() => descartar(user, patientId, examId));
  if (r.error !== undefined) return r;
  redirect(base(patientId));
}

export async function notaPerioAction(patientId: string, examId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("notaPerioAction");
  const r = await intentar(() => anotar(user, patientId, examId, String(form.get("body") ?? "")));
  if (r.error !== undefined) return r;
  revalidatePath(`${base(patientId)}/${examId}`);
  return { ok: "Nota agregada." };
}

export async function preferenciasPerioAction(patientId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("preferenciasPerioAction");
  const r = await intentar(() => guardarPreferencias(user, Object.fromEntries(form)));
  if (r.error !== undefined) return r;
  revalidatePath(base(patientId), "layout");
  return { ok: "Preferencias guardadas." };
}
