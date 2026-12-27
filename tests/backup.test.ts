import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addAssistant, login, setupClinic, userBySession } from "@/lib/accounts";
import { appointmentsOn, createAppointment, reschedule } from "@/lib/appointments";
import { addService, createCharge, recordInvoice, voidRecord } from "@/lib/billing";
import { addExpense } from "@/lib/expenses";
import { verificarPago } from "@/lib/pendientes";
import { guardarAdaptadorFiscal } from "@/lib/seniat";
import { addClinicDocument, addObligation, completeObligation, listObligations } from "@/lib/paperwork";
import { addMissedCall, markFollowUp } from "@/lib/followup";
import { saveRate } from "@/lib/rates";
import { allowWhatsapp, markSent } from "@/lib/reminders";
import { saveHours } from "@/lib/schedule";
import { dateKey } from "@/lib/time";
import { backupName, backupNow, backupStatus, backupWarning, filesToDelete, isDue, runDueBackups, saveBackupConfig } from "@/lib/backup";
import { SKIPPED_TABLES, TABLES } from "@/lib/backup-format";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { addAttachment, readAttachment, signConsent } from "@/lib/documents";
import { addAddendum, addToothRecord, addVisit, patientHistory } from "@/lib/history";
import { createPatient, saveClinicalProfile } from "@/lib/patients";
import { abrirRevision, anotar, cerrar, guardar, revisiones } from "@/lib/perio-db";

const password = "clave-de-prueba-1";
const secret = "respaldo-de-prueba-ñ1";
const visit = { reason: "Control", findings: "Placa «inferior»\ncon salto de línea", diagnosis: "", treatment: "", indications: "", next_step: "" };
let dentist: User;
let assistant: User;
let patientId: string;
let attachmentId: string;
let root: string;
let folder: string;
const bytes = new Uint8Array(300_000).map((_, i) => (i < 4 ? [0x89, 0x50, 0x4e, 0x47][i] : (i * 31) % 256));

const restore = (file: string, dir: string, pass = secret, extra: string[] = []) =>
  promisify(execFile)(process.execPath, ["scripts/restore.mjs", file, ...extra], {
    env: { ...process.env, BACKUP_PASSWORD: pass, DATA_DIR: dir, DATABASE_URL: "" },
  });

/** Deja al menos una fila en cada tabla de dinero y papeleo. */
async function seedMoney() {
  await sql("insert into clinic_branches (id, clinic_id, name, is_default) values ('sede-1', (select id from clinics limit 1), 'Centro', true)");
  await sql("update appointments set branch_id='sede-1'");
  await saveHours(dentist, { days: [1, 3], from: "09:00", to: "15:00", breakFrom: "", breakTo: "" });
  await allowWhatsapp(dentist, patientId);
  const [{ id: appointmentId }] = await appointmentsOn(dentist, "2027-03-11");
  await markSent(dentist, appointmentId, "24h");
  await markFollowUp(dentist, patientId);
  await addMissedCall(dentist, { phone: "0414-7654321", name: "Nuevo", note: "" });
  await saveRate(dentist, dateKey(), "948,46380000");
  await addService(dentist, "Limpieza", "30");
  const charge = await createCharge(dentist, {
    patientId, rate: "", items: [{ name: "Limpieza «profunda»", usd: "30" }], payment: { method: "zelle", amount: "10", rate: "" },
  });
  await recordInvoice(dentist, charge, { number: "1", control: "00-000001" });
  const expense = await addExpense(dentist, {
    supplierName: "Depósito", supplierRif: "J-2", docType: "factura", docNumber: "9", control: "", category: "Insumos",
    currency: "USD", amount: "5", rate: "", support: bytes,
  });
  await voidRecord(dentist, "expense", expense, "repetido");
  await addClinicDocument(dentist, { title: "Permiso sanitario", expires: "2027-03-01", file: bytes });
  const [{ id: pagoId }] = await sql<{ id: string }>("select id from payments limit 1");
  await verificarPago(dentist, pagoId);
  await guardarAdaptadorFiscal(dentist, { mode: "interno", providerName: "", providerRif: "", authorization: "" });
  await addObligation(dentist, { title: "Declarar", due: "2027-01-31", repeats: "mensual", notes: "" });
  const [obligation] = await listObligations(dentist);
  await completeObligation(dentist, obligation.id, obligation.due_on);
  // Una baja (se respalda) y una cola de WhatsApp (no se respalda).
  await sql("insert into wa_optout (phone, source) values ('584141234567', 'baja')");
  await sql(
    "insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template) values ('wa-prueba-1', (select id from clinics limit 1), $1, $2, 'r24', '584141234567', '2027-03-11T13:00:00Z', 'recordatorio')",
    [appointmentId, patientId],
  );
}

async function dumpAll() {
  const all: Record<string, string[]> = {};
  for (const { name, order } of TABLES) {
    all[name] = (await sql<{ row: string }>(`select to_jsonb(t)::text as row from ${name} t order by ${order}`)).map((r) => r.row);
  }
  return all;
}

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  root = await mkdtemp(path.join(tmpdir(), "odonto-respaldo-"));
  folder = path.join(root, "copias");
  await setupClinic("Consultorio Test", "J-1", { fullName: "Dra Prueba", username: "dra", password });
  dentist = (await userBySession(await login("dra", password)))!;
  await addAssistant(dentist, { fullName: "Asistente Prueba", username: "asis", password });
  await sql("update users set must_change=false where username='asis'"); // ya cambió la inicial
  assistant = (await userBySession(await login("asis", password)))!;

  patientId = await createPatient(dentist, { full_name: "José Núñez", id_type: "V", id_number: "12345678", birth_date: "1980-01-31" });
  await saveClinicalProfile(dentist, patientId, { antecedents: ["diabetes", "asma"], allergies: 'látex "natural"', medications: "", antecedent_notes: "" });
  await createAppointment(dentist, { patientId }, { date: "2027-03-10", time: "09:00", minutes: 45, reason: "Control" });
  const [first] = await appointmentsOn(dentist, "2027-03-10");
  await reschedule(dentist, first.id, { date: "2027-03-11", time: "09:00", minutes: 45, reason: "Control" });
  const visitId = await addVisit(dentist, patientId, visit);
  await addAddendum(dentist, visitId, "Aclaratoria");
  await addToothRecord(dentist, patientId, 36, "O", "caries");
  const perio = await abrirRevision(dentist, patientId);
  await guardar(dentist, patientId, perio, [["16.v.0.pd", 6], ["16.v.0.gm", 0]]);
  await cerrar(dentist, patientId, perio, 1);
  await anotar(dentist, patientId, perio, "Nota «periodontal»");
  await abrirRevision(dentist, patientId); // y un borrador abierto
  attachmentId = await addAttachment(dentist, patientId, { kind: "radiografia", title: "Rx", fromPatient: true, bytes });
  await signConsent(dentist, patientId, { title: "T", body: "B", signerName: "José", signerId: "V-1", relationship: "paciente", signature: "data:image/png;base64,AAAA" });
  await seedMoney();
}, 60_000);

afterAll(async () => {
  await closeDb();
  await rm(root, { recursive: true, force: true });
});

describe("reglas del respaldo", () => {
  it("conserva el último de cada día durante 30 días y no toca otros archivos", () => {
    const names = Array.from({ length: 33 }, (_, i) => backupName(new Date(Date.UTC(2027, 0, 1 + i, 15))));
    const earlier = backupName(new Date(Date.UTC(2027, 1, 2, 12)));
    const removed = filesToDelete([...names, earlier, "fotos.zip", "respaldo-viejo.odb"]);
    expect(removed.sort()).toEqual([names[0], names[1], names[2], earlier].sort());
  });

  it("decide cuándo toca y cuándo avisar", () => {
    const now = new Date("2027-03-10T12:00:00Z");
    const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
    expect(isDue(null, false, now)).toBe(true);
    expect(isDue(ago(1), true, now)).toBe(false);
    expect(isDue(ago(3), true, now)).toBe(true);
    expect(isDue(ago(3), false, now)).toBe(false);
    expect(isDue(ago(25), false, now)).toBe(true);
    const status = { folder: "x", lastSuccessAt: ago(3), lastFile: "f", lastBytes: 1, lastError: null, sameDisk: false };
    expect(backupWarning(null, now)).toContain("no tienen respaldo");
    expect(backupWarning(status, now)).toBeNull();
    expect(backupWarning({ ...status, lastSuccessAt: ago(72) }, now)).toContain("dos días");
    expect(backupWarning({ ...status, lastError: "Disco lleno." }, now)).toContain("Disco lleno");
  });

  it("respalda todas las tablas que existen", async () => {
    const rows = await sql<{ table_name: string }>("select table_name from information_schema.tables where table_schema=current_schema()");
    expect(rows.map((r) => r.table_name).sort()).toEqual([...TABLES.map((t) => t.name), ...SKIPPED_TABLES].sort());
  });

  it("solo el odontólogo configura, con carpeta completa y contraseña", async () => {
    await expect(saveBackupConfig(assistant, { folder, password: secret, password2: secret })).rejects.toThrow("Solo el odontólogo");
    await expect(saveBackupConfig(dentist, { folder: "copias", password: secret, password2: secret })).rejects.toThrow("ruta completa");
    await expect(saveBackupConfig(dentist, { folder, password: "corta", password2: "corta" })).rejects.toThrow("8 caracteres");
    await expect(saveBackupConfig(dentist, { folder, password: secret, password2: `${secret}x` })).rejects.toThrow("no coinciden");
    expect(await backupStatus(dentist)).toBeNull();
    await expect(backupNow(dentist)).rejects.toThrow("Primero configure");
  });
});

describe("copia y restauración", () => {
  let file: string;
  let before: Record<string, string[]>;

  it("guarda una copia cifrada y la marca como buena", async () => {
    await saveBackupConfig(dentist, { folder, password: secret, password2: secret });
    await runDueBackups();
    const status = (await backupStatus(dentist))!;
    expect(status.lastError).toBeNull();
    expect(await readdir(folder)).toEqual([status.lastFile]);
    file = path.join(folder, status.lastFile!);
    const content = await readFile(file);
    for (const text of ["José", "Núñez", "12345678", "diabetes"]) expect(content.includes(text)).toBe(false);
    before = await dumpAll();
  }, 60_000);

  it("si no se puede escribir, lo dice", async () => {
    const blocker = path.join(root, "no-es-carpeta");
    await writeFile(blocker, "x");
    await sql("update backup_config set folder=$1", [blocker]);
    await expect(backupNow(dentist)).rejects.toThrow("No se pudo guardar");
    expect((await backupStatus(dentist))!.lastError).toContain("No se pudo guardar");
    await sql("update backup_config set folder=$1, last_error=null", [folder]);
  }, 60_000);

  it("con contraseña mala o archivo alterado no escribe nada", async () => {
    const target = path.join(root, "mala");
    await expect(restore(file, target, "otra-contraseña")).rejects.toThrow("Contraseña incorrecta");
    const damaged = Buffer.from(await readFile(file));
    damaged[damaged.length - 40] ^= 1;
    const copy = path.join(root, "alterado.odb");
    await writeFile(copy, damaged);
    await expect(restore(copy, target)).rejects.toThrow("Contraseña incorrecta o respaldo dañado");
    expect(existsSync(target)).toBe(false);
    const { stdout } = await restore(file, target, secret, ["--revisar"]);
    expect(stdout).toContain("1 pacientes, 1 evoluciones, 2 citas, 1 archivos, 1 consentimientos");
    expect(existsSync(target)).toBe(false);
  }, 60_000);

  it("restaura en una carpeta nueva todo igual y se puede seguir trabajando", async () => {
    const target = path.join(root, "restaurada");
    await restore(file, target);
    await expect(restore(file, target)).rejects.toThrow("Ya hay datos");

    await closeDb();
    process.env.DATA_DIR = target;
    const after = await dumpAll();
    // La copia se tomó justo antes de anotar su propio resultado.
    const { backup_config: restoredConfig, ...restored } = after;
    const { backup_config: originalConfig, ...original } = before;
    expect(restored).toEqual(original);
    expect(restoredConfig).toHaveLength(originalConfig.length);
    expect(restored.wa_optout).toHaveLength(1);
    expect((await sql<{ n: number }>("select count(*)::int as n from wa_outbound"))[0].n).toBe(0);

    const user = (await userBySession(await login("dra", password)))!;
    expect((await patientHistory(user, patientId)).intact).toBe(true);
    expect(Buffer.from((await readAttachment(user, attachmentId))!.content).equals(Buffer.from(bytes))).toBe(true);
    await addVisit(user, patientId, { ...visit, reason: "Después de restaurar" });
    expect((await patientHistory(user, patientId)).visits).toHaveLength(2);
    await expect(sql("delete from visits")).rejects.toThrow("no se modifica");
  }, 90_000);
});
