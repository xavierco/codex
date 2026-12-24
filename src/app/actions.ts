"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  addAssistant, changePassword, createRecoveryCode, createSession, deactivateUser, destroySession, login, recoverAccount, REMEMBER_DAYS, SESSION_DAYS, setAssistantPassword, setupClinic,
} from "@/lib/accounts";
import { changeStatus, createAppointment, reschedule } from "@/lib/appointments";
import { backupNow, saveBackupConfig } from "@/lib/backup";
import { UserError } from "@/lib/core";
import { addAttachment, MAX_FILE_BYTES, signConsent } from "@/lib/documents";
import { addAddendum, addToothRecord, addVisit, VISIT_FIELDS, VisitInput } from "@/lib/history";
import { LOGO_MESSAGE, MAX_LOGO_BYTES, removeLogo, saveLogo, setLogoShowName } from "@/lib/logo";
import type { Surface } from "@/lib/odontogram";
import { createPatient, PatientInput, saveClinicalProfile, updatePatient } from "@/lib/patients";
import { requireUser, sessionToken, setSessionCookie, takeSessionCookie } from "@/lib/session";
import type { Status } from "@/lib/statuses";
import { markReviewed } from "@/lib/whatsapp/review";

export type FormState = { error?: string; ok?: string };

/** Muestra los errores esperados en el formulario; lo inesperado sigue su curso. */
async function attempt<T>(fn: () => Promise<T>): Promise<{ value: T; error?: undefined } | { error: string }> {
  try {
    return { value: await fn() };
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

const patientInput = (form: FormData): PatientInput => ({
  full_name: text(form, "full_name"),
  id_type: text(form, "id_type"),
  id_number: text(form, "id_number"),
  birth_date: text(form, "birth_date"),
  sex: text(form, "sex"),
  phone: text(form, "phone"),
  email: text(form, "email"),
  address: text(form, "address"),
  guardian_name: text(form, "guardian_name"),
  guardian_phone: text(form, "guardian_phone"),
  whatsapp_opt_in: form.get("whatsapp_opt_in") === "on",
});

export async function loginAction(_: FormState, form: FormData): Promise<FormState> {
  const days = form.get("remember") === "on" ? REMEMBER_DAYS : SESSION_DAYS;
  const result = await attempt(() => login(text(form, "username"), text(form, "password"), days));
  if (result.error !== undefined) return result;
  await setSessionCookie(result.value, days);
  redirect("/");
}

export async function setupAction(_: FormState, form: FormData): Promise<FormState> {
  const result = await attempt(async () => {
    if (text(form, "password") !== text(form, "password2")) throw new UserError("Las contraseñas no coinciden.");
    const userId = await setupClinic(text(form, "clinic"), text(form, "rif"), {
      fullName: text(form, "full_name"),
      username: text(form, "username"),
      password: text(form, "password"),
    });
    return createSession(userId);
  });
  if (result.error !== undefined) return result;
  await setSessionCookie(result.value);
  redirect("/");
}

export async function logoutAction() {
  const token = await takeSessionCookie();
  if (token) await destroySession(token);
  redirect("/ingresar");
}

export async function createPatientAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const result = await attempt(() => createPatient(user, patientInput(form)));
  if (result.error !== undefined) return result;
  redirect(`/pacientes/${result.value}`);
}

export async function updatePatientAction(id: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const result = await attempt(() => updatePatient(user, id, patientInput(form)));
  if (result.error !== undefined) return result;
  redirect(`/pacientes/${id}`);
}

export async function saveProfileAction(id: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const result = await attempt(() =>
    saveClinicalProfile(user, id, {
      antecedents: form.getAll("antecedents").map(String),
      allergies: text(form, "allergies"),
      medications: text(form, "medications"),
      antecedent_notes: text(form, "antecedent_notes"),
    }),
  );
  if (result.error !== undefined) return result;
  revalidatePath(`/pacientes/${id}`);
  return { ok: "Antecedentes guardados." };
}

const slot = (form: FormData) => ({
  date: text(form, "date"),
  time: text(form, "time"),
  minutes: Number(text(form, "minutes")),
  reason: text(form, "reason"),
});

export async function createAppointmentAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const patientId = text(form, "patient_id");
  const who = patientId
    ? { patientId }
    : { newPatient: { full_name: text(form, "full_name"), phone: text(form, "phone"), whatsapp_opt_in: form.get("whatsapp_opt_in") === "on" } };
  const result = await attempt(() => createAppointment(user, who, slot(form)));
  if (result.error !== undefined) return result;
  redirect(`/?dia=${text(form, "date")}`);
}

export async function rescheduleAction(id: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const result = await attempt(() => reschedule(user, id, slot(form)));
  if (result.error !== undefined) return result;
  redirect(`/citas/${result.value}?nueva=1`);
}

export async function statusAction(id: string, next: Status, _: FormState): Promise<FormState> {
  const user = await requireUser();
  const result = await attempt(() => changeStatus(user, id, next));
  revalidatePath("/");
  revalidatePath("/manana");
  return result.error !== undefined ? result : {};
}

export async function visitAction(patientId: string, appointmentId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const input = Object.fromEntries(VISIT_FIELDS.map((f) => [f, text(form, f)])) as VisitInput;
  const result = await attempt(() => addVisit(user, patientId, input, appointmentId));
  if (result.error !== undefined) return result;
  redirect(`/pacientes/${patientId}`);
}

export async function addendumAction(patientId: string, visitId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const result = await attempt(() => addAddendum(user, visitId, text(form, "body")));
  if (result.error !== undefined) return result;
  revalidatePath(`/pacientes/${patientId}`);
  return { ok: "Nota agregada." };
}

export async function toothAction(patientId: string, tooth: number, surface: Surface | null, condition: string): Promise<FormState> {
  const user = await requireUser();
  const result = await attempt(() => addToothRecord(user, patientId, tooth, surface, condition));
  revalidatePath(`/pacientes/${patientId}/odontograma`);
  return result.error !== undefined ? result : {};
}

export async function uploadAction(patientId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const file = form.get("file");
  const result = await attempt(async () => {
    if (!(file instanceof File) || !file.size) throw new UserError("Seleccione un archivo.");
    if (file.size > MAX_FILE_BYTES) throw new UserError("El archivo supera los 8 MB.");
    return addAttachment(user, patientId, {
      kind: text(form, "kind"),
      title: text(form, "title"),
      fromPatient: form.get("from_patient") === "on",
      bytes: new Uint8Array(await file.arrayBuffer()),
    });
  });
  if (result.error !== undefined) return result;
  revalidatePath(`/pacientes/${patientId}/archivos`);
  return { ok: "Archivo guardado." };
}

export async function consentAction(patientId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const result = await attempt(() =>
    signConsent(user, patientId, {
      title: text(form, "title"),
      body: text(form, "body"),
      signerName: text(form, "signer_name"),
      signerId: text(form, "signer_id"),
      relationship: text(form, "relationship"),
      signature: text(form, "signature"),
    }),
  );
  if (result.error !== undefined) return result;
  revalidatePath(`/pacientes/${patientId}/consentimientos`);
  return { ok: "Consentimiento firmado y guardado." };
}

export async function addAssistantAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const result = await attempt(() =>
    addAssistant(user, { fullName: text(form, "full_name"), username: text(form, "username"), password: text(form, "password") }),
  );
  if (result.error !== undefined) return result;
  revalidatePath("/ajustes");
  return { ok: "Usuario creado." };
}

export async function deactivateUserAction(id: string, _: FormState): Promise<FormState> {
  const user = await requireUser();
  const result = await attempt(() => deactivateUser(user, id));
  revalidatePath("/ajustes");
  return result.error !== undefined ? result : {};
}

export async function saveBackupAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const result = await attempt(async () => {
    await saveBackupConfig(user, { folder: text(form, "folder"), password: text(form, "password"), password2: text(form, "password2") });
    // Se hace uno de una vez para que el odontólogo vea que funciona.
    await backupNow(user);
  });
  revalidatePath("/ajustes");
  return result.error !== undefined ? result : { ok: "Respaldo configurado y primera copia guardada." };
}

export async function uploadLogoAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const file = form.get("logo");
  const result = await attempt(async () => {
    if (!(file instanceof File) || !file.size) throw new UserError(LOGO_MESSAGE);
    if (file.size > MAX_LOGO_BYTES) throw new UserError(LOGO_MESSAGE);
    return saveLogo(user, { type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) }, form.has("show_name"));
  });
  if (result.error !== undefined) return result;
  revalidatePath("/", "layout");
  revalidatePath("/ajustes");
  return { ok: "Logo guardado." };
}

export async function removeLogoAction(_: FormState): Promise<FormState> {
  const user = await requireUser();
  const result = await attempt(() => removeLogo(user));
  if (result.error !== undefined) return result;
  revalidatePath("/", "layout");
  revalidatePath("/ajustes");
  return { ok: "Logo quitado." };
}

export async function setLogoNameAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const result = await attempt(() => setLogoShowName(user, form.has("show_name")));
  if (result.error !== undefined) return result;
  revalidatePath("/", "layout");
  revalidatePath("/ajustes");
  return { ok: "Preferencia guardada." };
}

export async function backupNowAction(_: FormState): Promise<FormState> {
  const user = await requireUser();
  const result = await attempt(() => backupNow(user));
  revalidatePath("/ajustes");
  return result.error !== undefined ? result : { ok: "Copia guardada." };
}

const repeated = (form: FormData) => {
  if (text(form, "password") !== text(form, "password2")) throw new UserError("Las contraseñas no coinciden.");
  return text(form, "password");
};

export async function changePasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const result = await attempt(async () => changePassword(user, text(form, "current"), repeated(form), await sessionToken()));
  return result.error !== undefined ? result : { ok: "Contraseña cambiada." };
}

export async function recoveryCodeAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const result = await attempt(() => createRecoveryCode(user, text(form, "current")));
  if (result.error !== undefined) return result;
  revalidatePath("/ajustes");
  return { ok: `Anótelo ahora fuera de la computadora, no se vuelve a mostrar:\n${result.value}` };
}

export async function recoverAction(_: FormState, form: FormData): Promise<FormState> {
  const result = await attempt(async () => recoverAccount(text(form, "username"), text(form, "code"), repeated(form)));
  if (result.error !== undefined) return result;
  await setSessionCookie(result.value);
  redirect("/ajustes");
}

export async function markReviewedAction(id: string, _: FormState): Promise<FormState> {
  const user = await requireUser();
  const result = await attempt(() => markReviewed(user, id));
  revalidatePath("/");
  return result.error !== undefined ? result : {};
}

export async function assistantPasswordAction(id: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const result = await attempt(() => setAssistantPassword(user, id, text(form, "password")));
  return result.error !== undefined ? result : { ok: "Contraseña nueva guardada." };
}
