"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/app/actions";
import { addPayment, addService, createCharge, PaymentInput, recordInvoice, removeService, saveFiscalData, voidRecord, VoidKind } from "@/lib/billing";
import { UserError } from "@/lib/core";
import { addExpense } from "@/lib/expenses";
import { addClinicDocument, addObligation, addSuggested, archiveClinicDocument, completeObligation, removeObligation } from "@/lib/paperwork";
import { fetchBcvRate, saveRate } from "@/lib/rates";
import { requireUser } from "@/lib/session";
import type { User } from "@/lib/core";
import { formatRate } from "@/lib/money";
import { formatDate } from "@/lib/time";

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

/** Ejecuta con el usuario de la sesión y muestra los errores esperados en el formulario. */
async function run(fn: (user: User) => Promise<unknown>, ok: string, ...paths: string[]): Promise<FormState> {
  const user = await requireUser();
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

const payment = (form: FormData): PaymentInput => ({
  method: text(form, "method"),
  amount: text(form, "amount"),
  rate: text(form, "rate"),
  date: text(form, "date"),
  reference: text(form, "reference"),
});

export async function saveRateAction(_: FormState, form: FormData): Promise<FormState> {
  return run((user) => saveRate(user, text(form, "rate_date"), text(form, "rate")), "Tasa guardada.", "/caja");
}

export async function fetchRateAction(_: FormState): Promise<FormState> {
  let found: Awaited<ReturnType<typeof fetchBcvRate>> | undefined;
  const state = await run(async (user) => (found = await fetchBcvRate(user)), "", "/caja");
  if (!found) return state;
  const note = found.future ? " Es la del próximo día hábil: se usará a partir de esa fecha." : "";
  return { ok: `BCV: ${formatRate(found.rate)} con fecha valor ${formatDate(found.day)}.${note}` };
}

export async function createChargeAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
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
    });
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
  redirect(`/caja/cobros/${id}`);
}

export async function addPaymentAction(chargeId: string, _: FormState, form: FormData): Promise<FormState> {
  return run((user) => addPayment(user, chargeId, payment(form)), "Pago registrado.", `/caja/cobros/${chargeId}`);
}

export async function invoiceAction(chargeId: string, creditNote: boolean, _: FormState, form: FormData): Promise<FormState> {
  return run(
    (user) => recordInvoice(user, chargeId, { number: text(form, "number"), control: text(form, "control"), date: text(form, "issued_on"), creditNote }),
    "Número anotado.",
    `/caja/cobros/${chargeId}`,
  );
}

export async function voidAction(kind: VoidKind, id: string, path: string, _: FormState, form: FormData): Promise<FormState> {
  return run((user) => voidRecord(user, kind, id, text(form, "reason")), "Anulado.", path);
}

export async function addExpenseAction(_: FormState, form: FormData): Promise<FormState> {
  return run(
    async (user) =>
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
  return run((user) => addService(user, text(form, "name"), text(form, "price")), "Agregado.", "/ajustes");
}

export async function removeServiceAction(id: string, _: FormState): Promise<FormState> {
  return run((user) => removeService(user, id), "", "/ajustes");
}

export async function fiscalDataAction(_: FormState, form: FormData): Promise<FormState> {
  return run(
    (user) => saveFiscalData(user, { legal_name: text(form, "legal_name"), rif: text(form, "rif"), address: text(form, "address") }),
    "Datos guardados.",
    "/ajustes",
  );
}

export async function addObligationAction(_: FormState, form: FormData): Promise<FormState> {
  return run(
    (user) => addObligation(user, { title: text(form, "title"), due: text(form, "due"), repeats: text(form, "repeats"), notes: text(form, "notes") }),
    "Agregada.",
    "/papeleo",
  );
}

export async function suggestedAction(_: FormState): Promise<FormState> {
  return run((user) => addSuggested(user), "Propuestas agregadas. Revise las fechas con su contador.", "/papeleo");
}

export async function completeObligationAction(id: string, dueOn: string, _: FormState): Promise<FormState> {
  return run((user) => completeObligation(user, id, dueOn), "Listo.", "/papeleo");
}

export async function removeObligationAction(id: string, _: FormState): Promise<FormState> {
  return run((user) => removeObligation(user, id), "", "/papeleo");
}

export async function addDocumentAction(_: FormState, form: FormData): Promise<FormState> {
  return run(
    async (user) => addClinicDocument(user, { title: text(form, "title"), expires: text(form, "expires"), file: await fileBytes(form) }),
    "Documento guardado.",
    "/papeleo",
  );
}

export async function archiveDocumentAction(id: string, _: FormState): Promise<FormState> {
  return run((user) => archiveClinicDocument(user, id), "", "/papeleo");
}
