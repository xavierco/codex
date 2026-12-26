"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  changePassword, createRecoveryCode, createSession, deactivateUser, reactivateUser, destroySession, guardarContacto, login, recoverAccount, REMEMBER_DAYS, SESSION_DAYS, setupClinic, userBySession,
} from "@/lib/accounts";
import { changeStatus, createAppointment, reschedule, YaTieneCita } from "@/lib/appointments";
import { movilTitular, TELEFONO_MALO } from "@/lib/contacto";
import { CamposError, User, UserError } from "@/lib/core";
import { activarCuenta, CrearClave, VENCIDA } from "@/lib/accounts";
import { altaPersona, validarPersona } from "@/lib/alta";
import { cambiarMiNombre, darAcceso, setDoctorActive, updateDoctor } from "@/lib/doctors";
import { conTrato } from "@/lib/trato";
import { editarAsistente, reenviarAsistente } from "@/lib/asistentes";
import { cancelReferral, createReferral } from "@/lib/referrals";
import { darClaveTemporal, marcarAvisoTemporalVisto, pedirConfirmacion } from "@/lib/email-reset";
import { partesMovil } from "@/lib/contacto";
import { correoActivo } from "@/lib/mail";
import { ipDeVisitante } from "@/lib/support/ip";
import { addAttachment, addPaperPage, anularPapel, MAX_FILE_BYTES, signConsent, subirPapel } from "@/lib/documents";
import { addAddendum, addToothRecord, addVisit, VISIT_FIELDS, VisitInput } from "@/lib/history";
import { LOGO_MESSAGE, MAX_LOGO_BYTES, removeLogo, saveLogo, setLogoShowName } from "@/lib/logo";
import type { Surface } from "@/lib/odontogram";
import { createPatient, PatientInput, saveClinicalProfile, updatePatient } from "@/lib/patients";
import { requirePermiso } from "@/lib/guardas";
import { esModo } from "@/lib/temas";
import { recordarModo, recordarTema, sessionToken, setSessionCookie, takeSessionCookie } from "@/lib/session";
import { guardarTema } from "@/lib/tema";
import type { Status } from "@/lib/statuses";
import { markReviewed } from "@/lib/whatsapp/review";

export type FormState = {
  error?: string; ok?: string;
  /** Error de cada campo. */
  campos?: Record<string, string>;
  /** Primer ingreso: el teléfono que ya está en la cuenta. */
  movil?: { prefijo: string; numero: string };
  /** Contraseña temporal recién creada: se muestra una vez. */
  clave?: string;
  /** El paciente ya tiene cita ese día: se pregunta antes de guardar. */
  repetida?: { aviso: string; dia: string };
};

/** Muestra los errores esperados en el formulario; lo inesperado sigue su curso. */
async function attempt<T>(fn: () => Promise<T>): Promise<{ value: T; error?: undefined } | { error: string; campos?: Record<string, string>; repetida?: FormState["repetida"] }> {
  try {
    return { value: await fn() };
  } catch (error) {
    if (error instanceof YaTieneCita) return { error: "", repetida: { aviso: error.message, dia: error.dia } };
    if (error instanceof CamposError) return { error: error.message, campos: error.campos };
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

const contactoInput = (form: FormData) => ({ email: text(form, "email"), phone: text(form, "phone"), prefijo: text(form, "phone_prefix") });
const personaInput = (form: FormData) => ({
  ...contactoInput(form), title: text(form, "title"), name: text(form, "name"), specialty: text(form, "specialty"), other: text(form, "other"),
  access: text(form, "access"), confirma: form.get("confirma") === "on", username: text(form, "username"),
});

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
  let token: string;
  try {
    token = await login(text(form, "username"), text(form, "password"), days);
  } catch (error) {
    if (error instanceof CrearClave && error.message !== VENCIDA) return { ok: error.message, movil: error.telefono ? partesMovil(error.telefono) : undefined };
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
  await setSessionCookie(token, days);
  redirect("/");
}

export async function activarAction(_: FormState, form: FormData): Promise<FormState> {
  const result = await attempt(async () => {
    if (text(form, "password") !== text(form, "password2")) throw new UserError("Las contraseñas no coinciden.");
    const contacto = form.has("phone") ? { prefijo: text(form, "phone_prefix"), telefono: text(form, "phone"), whatsapp: form.get("whatsapp_soporte") === "on" } : undefined;
    return activarCuenta(text(form, "username"), text(form, "temporal"), text(form, "password"), contacto);
  });
  if (result.error !== undefined) return result;
  await setSessionCookie(result.value);
  redirect("/");
}

export async function setupAction(_: FormState, form: FormData): Promise<FormState> {
  const result = await attempt(async () => {
    if (text(form, "password") !== text(form, "password2")) throw new UserError("Las contraseñas no coinciden.");
    // Se revisa todo antes de crear nada, para que un error de tecleo no deje la cuenta a medias.
    const persona = { ...personaInput(form), name: text(form, "full_name") };
    const clinica = text(form, "clinic").trim().length < 3 ? { clinic: "Escriba el nombre del consultorio." } : undefined;
    const { username, email: correo, phone } = await validarPersona(persona, true, { ...clinica });
    const userId = await setupClinic(text(form, "clinic"), text(form, "rif"), {
      fullName: conTrato(persona.title, persona.name),
      specialty: persona.specialty === "Otra" ? persona.other.trim().slice(0, 60) : persona.specialty,
      username,
      password: text(form, "password"),
      phone: phone!,
      whatsapp: form.get("whatsapp_soporte") === "on",
    });
    return { token: await createSession(userId), correo };
  });
  if (result.error !== undefined) return result;
  const { token, correo } = result.value;
  await setSessionCookie(token);
  if (!correoActivo()) redirect("/");
  // Mismo flujo que en Ajustes. Si el envío falla, la cuenta ya existe y allí se puede pedir otra vez.
  const user = await userBySession(token);
  if (user) await attempt(async () => pedirConfirmacion(user, correo, "", ipDeVisitante(await headers())));
  redirect("/ajustes#cuenta");
}

export async function logoutAction() {
  const token = await takeSessionCookie();
  if (token) await destroySession(token);
  redirect("/ingresar");
}

export async function contactAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("contactAction");
  const result = await attempt(() =>
    guardarContacto(user, { prefijo: text(form, "phone_prefix"), telefono: text(form, "phone"), whatsapp: form.get("whatsapp_soporte") === "on" }),
  );
  if (result.error !== undefined) return result;
  revalidatePath("/", "layout");
  return { ok: "Guardado." };
}

export async function createPatientAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("createPatientAction");
  const result = await attempt(() => createPatient(user, patientInput(form)));
  if (result.error !== undefined) return result;
  redirect(`/pacientes/${result.value}`);
}

export async function updatePatientAction(id: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("updatePatientAction");
  const result = await attempt(() => updatePatient(user, id, patientInput(form)));
  if (result.error !== undefined) return result;
  redirect(`/pacientes/${id}`);
}

export async function saveProfileAction(id: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("saveProfileAction");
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

/** undefined = el formulario no preguntó por el médico. */
const medico = (form: FormData) => (form.has("doctor_id") ? text(form, "doctor_id") : undefined);

const slot = (form: FormData) => ({
  doctorId: medico(form),
  branchId: form.has("branch_id") ? text(form, "branch_id") : undefined,
  date: text(form, "date"),
  time: text(form, "time"),
  minutes: Number(text(form, "minutes")),
  reason: text(form, "reason"),
  otraEseDia: text(form, "otra_ese_dia") || undefined,
});

export async function miNombreAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("miNombreAction");
  const result = await attempt(() => cambiarMiNombre(user, {
    title: text(form, "title"), name: text(form, "full_name"), other: text(form, "other"),
    specialty: form.has("specialty") ? text(form, "specialty") : undefined,
  }));
  if (result.error !== undefined) return result;
  revalidatePath("/", "layout");
  return { ok: "Guardado. Lo ya firmado o emitido conserva el nombre de antes." };
}

export async function createAppointmentAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("createAppointmentAction");
  const patientId = text(form, "patient_id");
  const who = patientId
    ? { patientId, referralId: text(form, "referral_id") || undefined }
    : { newPatient: { full_name: text(form, "full_name"), phone: text(form, "phone"), whatsapp_opt_in: form.get("whatsapp_opt_in") === "on" } };
  const result = await attempt(() => createAppointment(user, who, slot(form)));
  if (result.error !== undefined) return result;
  redirect(`/?dia=${text(form, "date")}`);
}

export async function rescheduleAction(id: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("rescheduleAction");
  const result = await attempt(() => reschedule(user, id, slot(form)));
  if (result.error !== undefined) return result;
  redirect(`/citas/${result.value}?nueva=1`);
}

export async function statusAction(id: string, next: Status, _: FormState): Promise<FormState> {
  const user = await requirePermiso("statusAction");
  const result = await attempt(() => changeStatus(user, id, next));
  revalidatePath("/");
  revalidatePath("/manana");
  return result.error !== undefined ? result : {};
}

export async function visitAction(patientId: string, appointmentId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("visitAction");
  const input = Object.fromEntries(VISIT_FIELDS.map((f) => [f, text(form, f)])) as VisitInput;
  const result = await attempt(() => addVisit(user, patientId, input, appointmentId, medico(form)));
  if (result.error !== undefined) return result;
  redirect(`/pacientes/${patientId}`);
}

export async function addendumAction(patientId: string, visitId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("addendumAction");
  const result = await attempt(() => addAddendum(user, visitId, text(form, "body")));
  if (result.error !== undefined) return result;
  revalidatePath(`/pacientes/${patientId}`);
  return { ok: "Nota agregada." };
}

export async function toothAction(patientId: string, tooth: number, surface: Surface | null, condition: string): Promise<FormState> {
  const user = await requirePermiso("toothAction");
  const result = await attempt(() => addToothRecord(user, patientId, tooth, surface, condition));
  revalidatePath(`/pacientes/${patientId}/odontograma`);
  return result.error !== undefined ? result : {};
}

export async function referralAction(patientId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("referralAction");
  const result = await attempt(async () => createReferral(user, patientId, { from: text(form, "from"), to: text(form, "to"), reason: text(form, "reason") }));
  if (result.error !== undefined) return result;
  revalidatePath(`/pacientes/${patientId}`);
  return { ok: "Remisión guardada." };
}

export async function cancelReferralAction(id: string, _: FormState): Promise<FormState> {
  const user = await requirePermiso("cancelReferralAction");
  const result = await attempt(async () => cancelReferral(user, id));
  revalidatePath("/remisiones");
  revalidatePath("/pacientes/[id]", "page");
  return result.error !== undefined ? result : {};
}

const NO_ENVIADA = "Quedó guardado, pero la invitación NO se envió. Puede «Dar contraseña temporal» desde la lista. ";

export async function addDoctorAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("addDoctorAction");
  const result = await attempt(() => altaPersona(user, personaInput(form)));
  revalidatePath("/usuarios");
  if (result.error !== undefined) return result;
  const { invitado, aviso } = result.value;
  if (aviso) return { error: NO_ENVIADA + aviso };
  return { ok: invitado ? "Médico agregado. Le enviamos la invitación a su correo." : "Médico agregado." };
}

export async function accesoMedicoAction(id: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("accesoMedicoAction");
  const result = await attempt(() => darAcceso(user, id, { ...contactoInput(form), username: text(form, "username") }));
  revalidatePath("/usuarios");
  if (result.error !== undefined) return result;
  return result.value ? { error: NO_ENVIADA + result.value } : { ok: "Invitación enviada." };
}

export async function updateDoctorAction(id: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("updateDoctorAction");
  const result = await attempt(async () => updateDoctor(user, id, personaInput(form)));
  if (result.error !== undefined) return result;
  revalidatePath("/usuarios");
  return { ok: "Guardado." };
}

export async function doctorActiveAction(id: string, active: boolean, _: FormState): Promise<FormState> {
  const user = await requirePermiso("doctorActiveAction");
  const result = await attempt(() => setDoctorActive(user, id, active));
  revalidatePath("/usuarios");
  if (result.error !== undefined) return result;
  const citas = result.value;
  return citas ? { ok: `Quedan ${citas} ${citas === 1 ? "cita" : "citas"} por venir a su nombre: reprográmelas para cambiar el médico.` } : {};
}

export async function uploadAction(patientId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("uploadAction");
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

/** Una hoja de «Historia en papel»; la pantalla las sube de a una y reintenta si se corta. */
async function subirHoja(guardar: typeof addPaperPage, user: User, patientId: string, form: FormData): Promise<FormState> {
  const file = form.get("file");
  const result = await attempt(async () => {
    if (!(file instanceof File) || !file.size) throw new UserError("Seleccione un archivo.");
    if (file.size > MAX_FILE_BYTES) throw new UserError("La hoja supera los 8 MB.");
    await guardar(user, patientId, {
      docId: text(form, "doc"), page: Number(text(form, "page")), total: Number(text(form, "total")),
      title: text(form, "title"), date: text(form, "date"), bytes: new Uint8Array(await file.arrayBuffer()), name: file.name,
    });
  });
  if (result.error !== undefined) return result;
  if (text(form, "page") === text(form, "total")) revalidatePath(`/pacientes/${patientId}`, "layout");
  return { ok: "Guardada." };
}

export async function anularPapelAction(patientId: string, docId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("anularPapelAction");
  const result = await attempt(async () => anularPapel(user, patientId, docId, text(form, "reason")));
  if (result.error !== undefined) return result;
  revalidatePath(`/pacientes/${patientId}`, "layout");
  return { ok: "Carga anulada." };
}

export async function paperPageAction(patientId: string, form: FormData): Promise<FormState> {
  return subirHoja(addPaperPage, await requirePermiso("paperPageAction"), patientId, form);
}

export async function subirPapelAction(patientId: string, form: FormData): Promise<FormState> {
  return subirHoja(subirPapel, await requirePermiso("subirPapelAction"), patientId, form);
}

export async function consentAction(patientId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("consentAction");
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
  const user = await requirePermiso("addAssistantAction");
  const result = await attempt(() => altaPersona(user, personaInput(form), true));
  revalidatePath("/usuarios");
  if (result.error !== undefined) return result;
  const { aviso } = result.value;
  return aviso ? { error: NO_ENVIADA + aviso } : { ok: "Asistente agregada. Le enviamos la invitación a su correo." };
}

export async function editAssistantAction(id: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("editAssistantAction");
  const result = await attempt(async () => editarAsistente(user, id, text(form, "title"), text(form, "name")));
  if (result.error !== undefined) return result;
  revalidatePath("/usuarios");
  return { ok: "Guardado." };
}

export async function inviteAssistantAction(id: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("inviteAssistantAction");
  const result = await attempt(() => reenviarAsistente(user, id, contactoInput(form)));
  revalidatePath("/usuarios");
  if (result.error !== undefined) return result;
  return result.value ? { error: NO_ENVIADA + result.value } : { ok: "Invitación enviada." };
}

export async function assistantActiveAction(id: string, active: boolean, _: FormState): Promise<FormState> {
  const user = await requirePermiso("assistantActiveAction");
  const result = await attempt(() => (active ? reactivateUser(user, id) : deactivateUser(user, id)));
  revalidatePath("/usuarios");
  return result.error !== undefined ? result : {};
}

export async function uploadLogoAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("uploadLogoAction");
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
  const user = await requirePermiso("removeLogoAction");
  const result = await attempt(() => removeLogo(user));
  if (result.error !== undefined) return result;
  revalidatePath("/", "layout");
  revalidatePath("/ajustes");
  return { ok: "Logo quitado." };
}

export async function setLogoNameAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("setLogoNameAction");
  const result = await attempt(() => setLogoShowName(user, form.has("show_name")));
  if (result.error !== undefined) return result;
  revalidatePath("/", "layout");
  revalidatePath("/ajustes");
  return { ok: "Preferencia guardada." };
}

export async function setTemaAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("setTemaAction");
  const result = await attempt(async () => recordarTema(await guardarTema(user, text(form, "tema"))));
  if (result.error !== undefined) return result;
  await recordarModo(); // quien estaba en oscuro ve el tema que acaba de guardar
  revalidatePath("/", "layout");
  return { ok: "Apariencia guardada." };
}

/** Personal, de este equipo: no toca la base ni el tema del consultorio, así que no pide permiso. */
export async function modoAction(modo: string) {
  if (esModo(modo)) await recordarModo(modo);
}

const repeated = (form: FormData) => {
  if (text(form, "password") !== text(form, "password2")) throw new UserError("Las contraseñas no coinciden.");
  return text(form, "password");
};

export async function changePasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("changePasswordAction");
  const result = await attempt(async () => changePassword(user, text(form, "current"), repeated(form), await sessionToken()));
  return result.error !== undefined ? result : { ok: "Contraseña cambiada." };
}

export async function recoveryCodeAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("recoveryCodeAction");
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
  const user = await requirePermiso("markReviewedAction");
  const result = await attempt(() => markReviewed(user, id));
  revalidatePath("/");
  return result.error !== undefined ? result : {};
}

export async function darTemporalAction(id: string, _: FormState): Promise<FormState> {
  const user = await requirePermiso("darTemporalAction");
  const result = await attempt(() => darClaveTemporal(user, id));
  if (result.error !== undefined) return result;
  revalidatePath("/usuarios");
  const { clave, usuario, avisado } = result.value;
  return { clave, ok: `Usuario: ${usuario}. ${avisado ? "Le avisamos por correo." : "No se pudo avisarle por correo: dígaselo usted."}` };
}

export async function avisoTemporalAction() {
  const user = await requirePermiso("avisoTemporalAction");
  await marcarAvisoTemporalVisto(user);
  revalidatePath("/");
}
