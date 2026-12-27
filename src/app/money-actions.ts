"use server";

import { verificarPago } from "@/lib/pendientes";
import { guardarAdaptadorFiscal } from "@/lib/seniat";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/app/actions";
import { addPayment, addService, createCharge, PaymentInput, recordInvoice, removeService, saveFiscalData, voidRecord, VoidKind } from "@/lib/billing";
import { UserError } from "@/lib/core";
import { addExpense } from "@/lib/expenses";
import { addClinicDocument, addObligation, addSuggested, archiveClinicDocument, deleteClinicDocument, completeObligation, removeObligation } from "@/lib/paperwork";
import { fetchBcvRate, saveRate, tasaDelDia, type TasaDia } from "@/lib/rates";
import type { Clave } from "@/lib/permisos";
import { requirePermiso } from "@/lib/guardas";
import type { User } from "@/lib/core";
import { formatRate } from "@/lib/money";
import { formatDate, isDateKey } from "@/lib/time";

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

/** Ejecuta con el usuario de la sesión y muestra los errores esperados en el formulario. */
async function run(clave: Clave, fn: (user: User) => Promise<unknown>, ok: string, ...paths: string[]): Promise<FormState> {
  const user = await requirePermiso(clave);
  try {
    await fn(user);
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
  for (const path of paths) revalidatePath(path);
  return { ok };
}

async function fileBytes(form: FormData): Promise<Uint8Array | undefined> {
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return undefined;
  if (file.size > 8 * 1024 * 1024) throw new UserError("El archivo supera los 8 MB.");
  return new Uint8Array(await file.arrayBuffer());
}

/** Con «split_total» el formulario viene dividido: un method, amount y reference por tramo. */
function payment(form: FormData): PaymentInput {
  const amounts = form.getAll("amount").map(String);
  const references = form.getAll("reference").map(String);
  const tramos = form.getAll("method").map((method, i) => ({ method: String(method), amount: amounts[i] ?? "", reference: references[i] ?? "" }));
  const mixto = form.has("split_total");
  return {
    ...(tramos[0] ?? { method: "", amount: "", reference: "" }),
    rate: text(form, "rate"),
    date: text(form, "date"),
    branchId: text(form, "branch_id") || undefined,
    ...(mixto ? { tramos, total: text(form, "split_total") } : {}),
  };
}

export async function saveRateAction(_: FormState, form: FormData): Promise<FormState> {
  return run("saveRateAction", (user) => saveRate(user, text(form, "rate_date"), text(form, "rate")), "Tasa guardada.", "/caja");
}

export async function fetchRateAction(_: FormState): Promise<FormState> {
  let found: Awaited<ReturnType<typeof fetchBcvRate>> | undefined;
  const state = await run("fetchRateAction", async (user) => (found = await fetchBcvRate(user)), "", "/caja");
  if (!found) return state;
  const note = found.future ? " Es la del próximo día hábil: se usará a partir de esa fecha." : "";
  return { ok: `BCV: ${formatRate(found.rate)} con fecha valor ${formatDate(found.day)}.${note}` };
}

/** La tasa que corresponde al elegir otra fecha en un formulario. */
export async function tasaDelDiaAction(day: string): Promise<TasaDia | null> {
  const user = await requirePermiso("tasaDelDiaAction");
  return isDateKey(day) ? tasaDelDia(user, day) : null;
}

export async function createChargeAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("createChargeAction");
  const usd = form.getAll("item_usd").map(String);
  let id: string;
  try {
    id = await createCharge(user, {
      patientId: text(form, "patient_id"),
      date: text(form, "date"),
      rate: text(form, "rate"),
      items: form.getAll("item_name").map((name, i) => ({ name: String(name), usd: usd[i] ?? "" })),
      billName: text(form, "bill_name"),
      billId: text(form, "bill_id"),
      billAddress: text(form, "bill_address"),
      payment: payment(form),
      doctorId: form.has("doctor_id") ? text(form, "doctor_id") : undefined,
      opKey: text(form, "op_key") || undefined,
    });
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
  redirect(`/caja/cobros/${id}`);
}

export async function addPaymentAction(chargeId: string, _: FormState, form: FormData): Promise<FormState> {
  return run("addPaymentAction", (user) => addPayment(user, chargeId, payment(form), text(form, "op_key") || undefined), "Pago registrado.", `/caja/cobros/${chargeId}`);
}

export async function invoiceAction(chargeId: string, creditNote: boolean, _: FormState, form: FormData): Promise<FormState> {
  return run("invoiceAction", (user) => recordInvoice(user, chargeId, { number: text(form, "number"), control: text(form, "control"), date: text(form, "issued_on"), creditNote }),
    "Número anotado.",
    `/caja/cobros/${chargeId}`,
  );
}

export async function voidAction(kind: VoidKind, id: string, path: string, _: FormState, form: FormData): Promise<FormState> {
  return run("voidAction", (user) => voidRecord(user, kind, id, text(form, "reason")), "Anulado.", path);
}

export async function addExpenseAction(_: FormState, form: FormData): Promise<FormState> {
  return run("addExpenseAction", async (user) =>
      addExpense(user, {
        date: text(form, "date"),
        supplierName: text(form, "supplier_name"),
        supplierRif: text(form, "supplier_rif"),
        docType: text(form, "doc_type"),
        docNumber: text(form, "doc_number"),
        control: text(form, "control"),
        category: text(form, "category"),
        currency: text(form, "currency"),
        amount: text(form, "amount"),
        rate: text(form, "rate"),
        support: await fileBytes(form),
      }),
    "Gasto guardado.",
    "/caja/gastos",
  );
}

export async function addServiceAction(_: FormState, form: FormData): Promise<FormState> {
  return run("addServiceAction", (user) => addService(user, text(form, "name"), text(form, "price")), "Agregado.", "/ajustes");
}

export async function removeServiceAction(id: string, _: FormState): Promise<FormState> {
  return run("removeServiceAction", (user) => removeService(user, id), "", "/ajustes");
}

export async function fiscalDataAction(_: FormState, form: FormData): Promise<FormState> {
  return run("fiscalDataAction", (user) => saveFiscalData(user, { legal_name: text(form, "legal_name"), rif: text(form, "rif"), address: text(form, "address") }),
    "Datos guardados.",
    "/ajustes",
  );
}

export async function addObligationAction(_: FormState, form: FormData): Promise<FormState> {
  return run("addObligationAction", (user) => addObligation(user, { title: text(form, "title"), due: text(form, "due"), repeats: text(form, "repeats"), notes: text(form, "notes") }),
    "Agregada.",
    "/papeleo",
  );
}

export async function suggestedAction(_: FormState): Promise<FormState> {
  return run("suggestedAction", (user) => addSuggested(user), "Propuestas agregadas. Revise las fechas con su contador.", "/papeleo");
}

export async function completeObligationAction(id: string, dueOn: string, _: FormState): Promise<FormState> {
  return run("completeObligationAction", (user) => completeObligation(user, id, dueOn), "Listo.", "/papeleo");
}

export async function removeObligationAction(id: string, _: FormState): Promise<FormState> {
  return run("removeObligationAction", (user) => removeObligation(user, id), "", "/papeleo");
}

export async function addDocumentAction(_: FormState, form: FormData): Promise<FormState> {
  const file = form.get("file");
  return run("addDocumentAction", async (user) => addClinicDocument(user, {
    title: text(form, "title"), expires: text(form, "expires"), category: text(form, "category"),
    fileName: file instanceof File ? file.name : "", file: await fileBytes(form),
  }), "Documento guardado.", "/papeleo", "/papeleo/boveda");
}

export async function archiveDocumentAction(id: string, _: FormState): Promise<FormState> {
  return run("archiveDocumentAction", (user) => archiveClinicDocument(user, id), "", "/papeleo", "/papeleo/boveda");
}

export async function deleteDocumentAction(id: string, _: FormState): Promise<FormState> {
  return run("deleteDocumentAction", (user) => deleteClinicDocument(user, id), "", "/papeleo", "/papeleo/boveda");
}

export async function verificarPagoAction(id: string, _: FormState): Promise<FormState> {
  return run("verificarPagoAction", (user) => verificarPago(user, id), "", "/pendientes", "/papeleo/seniat");
}

export async function guardarFiscalAction(_: FormState, form: FormData): Promise<FormState> {
  return run("guardarFiscalAction", (user) => guardarAdaptadorFiscal(user, {
    mode: text(form, "mode"), providerName: text(form, "provider_name"), providerRif: text(form, "provider_rif"), authorization: text(form, "authorization_ref"),
  }), "Configuración guardada. No se emite ninguna factura desde Citadent.", "/papeleo/fiscal");
}
