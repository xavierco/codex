import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addAssistant, login, setupClinic, userBySession } from "@/lib/accounts";
import { deriveKey, newSalt, restoreBackup, writeBackup } from "@/lib/backup-format";
import type { User } from "@/lib/core";
import { closeDb, sql, transaction } from "@/lib/db";
import { addAttachment, addPaperPage, anularPapel, misCargas, listAttachments, listPaperDocs, MAX_HOJAS, paperPages, readAttachment, sinMetadatos } from "@/lib/documents";
import { createPatient } from "@/lib/patients";
import { detectExcel } from "@/lib/patient-io";
import { buildXlsx } from "@/lib/xlsx";
import { zip } from "@/lib/zip";

/** JPEG mínimo con un bloque EXIF (donde va el GPS) y un comentario. */
const segmento = (marca: number, texto: string) => Buffer.concat([Buffer.from([0xff, marca, 0, texto.length + 2]), Buffer.from(texto)]);
const FOTO = Buffer.concat([Buffer.from([0xff, 0xd8]), segmento(0xe0, "JFIF"), segmento(0xe1, "Exif GPS 10.48,-66.90"), segmento(0xfe, "comentario"), segmento(0xdb, "tabla"), Buffer.from([0xff, 0xda, 1, 2, 3, 0xff, 0xd9])]);
const PDF = Buffer.from("%PDF-1.4 hoja");
const DOC = "a".repeat(24);

let dentista: User, asistente: User, ajeno: User;
let paciente: string, otro: string;
const hoja = (page: number, total: number, mas: Partial<Parameters<typeof addPaperPage>[2]> = {}) =>
  addPaperPage(dentista, paciente, { docId: DOC, page, total, title: "Historia vieja", date: "2019-03-05", bytes: FOTO, ...mas });

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  const clave = "clave-de-prueba-1";
  await setupClinic("Consultorio Papel", "", { fullName: "Dra Papel", username: "papel", password: clave });
  dentista = (await userBySession(await login("papel", clave)))!;
  await addAssistant(dentista, { fullName: "Asis Papel", username: "asispapel", password: clave });
  await sql("update users set must_change=false where username='asispapel'"); // ya cambió la inicial
  asistente = (await userBySession(await login("asispapel", clave)))!;
  paciente = (await createPatient(dentista, { full_name: "Paciente Uno", id_type: "V", id_number: "111111" } as never)) as string;
  otro = (await createPatient(dentista, { full_name: "Paciente Dos", id_type: "V", id_number: "222222" } as never)) as string;
  // Otro consultorio en la misma base: no puede ver ni tocar nada.
  await sql("insert into clinics (id, name) values ('cli_ajena','Ajeno')");
  await sql("insert into users (id, clinic_id, username, full_name, password_hash, role) values ('usr_ajeno','cli_ajena','ajeno','Dr Ajeno','x','odontologo')");
  ajeno = { ...dentista, id: "usr_ajeno", clinicId: "cli_ajena" };
}, 60_000);

afterAll(async () => {
  await closeDb();
});

describe("historia en papel", () => {
  it("quita EXIF y comentarios, y deja la imagen", () => {
    const limpia = Buffer.from(sinMetadatos(FOTO));
    expect(limpia.toString("latin1")).not.toContain("GPS");
    expect(limpia.toString("latin1")).not.toContain("comentario");
    expect(limpia.toString("latin1")).toContain("JFIF");
    expect(limpia.subarray(-7)).toEqual(Buffer.from([0xff, 0xda, 1, 2, 3, 0xff, 0xd9]));
  });

  it("sube hoja por hoja; repetir una no la duplica; queda como un documento", async () => {
    await hoja(1, 3);
    expect(await listPaperDocs(dentista, paciente)).toMatchObject([{ hojas: 1, total: 3 }]);
    await hoja(2, 3);
    await hoja(2, 3);
    await hoja(3, 3, { bytes: PDF });
    expect(await listPaperDocs(dentista, paciente)).toMatchObject([{ doc_id: DOC, title: "Historia vieja", doc_date: "2019-03-05", hojas: 3, total: 3 }]);
    const paginas = await paperPages(dentista, paciente, DOC);
    expect(paginas.map((p) => [p.page, p.mime])).toEqual([[1, "image/jpeg"], [2, "image/jpeg"], [3, "application/pdf"]]);
    expect(Buffer.from((await readAttachment(dentista, paginas[0].id))!.content).toString("latin1")).not.toContain("GPS");
    expect(await sql("select 1 from audit_log where action='archivo_subido'")).toHaveLength(3);
    // No se mezcla con la galería de Archivos.
    await addAttachment(dentista, paciente, { kind: "foto", title: "Suelta", fromPatient: false, bytes: FOTO });
    expect((await listAttachments(dentista, paciente)).map((a) => a.title)).toEqual(["Suelta"]);
  });

  it("mismos permisos que Archivos: ni la asistente ni otro consultorio", async () => {
    await expect(async () => addPaperPage(asistente, paciente, { docId: DOC, page: 1, total: 1, title: "", date: "", bytes: FOTO })).rejects.toThrow("Solo el odontólogo");
    await expect(listPaperDocs(asistente, paciente)).rejects.toThrow("Solo el odontólogo");
    await expect(addPaperPage(ajeno, paciente, { docId: "b".repeat(24), page: 1, total: 1, title: "", date: "", bytes: FOTO })).rejects.toThrow("Paciente no encontrado");
    expect(await listPaperDocs(ajeno, paciente)).toEqual([]);
    expect(await paperPages(ajeno, paciente, DOC)).toEqual([]);
    const [p] = await paperPages(dentista, paciente, DOC);
    expect(await readAttachment(ajeno, p.id)).toBeNull();
    await expect(addPaperPage(dentista, otro, { docId: DOC, page: 4, total: 4, title: "", date: "", bytes: FOTO })).rejects.toThrow("otro paciente");
  });

  it.each([
    ["más hojas que el máximo", { total: MAX_HOJAS + 1 }],
    ["hoja fuera de rango", { page: 2, total: 1 }],
    ["identificador raro", { docId: "../x" }],
    ["fecha mala", { date: "ayer" }],
    ["algo que no es foto ni PDF", { bytes: Buffer.from("<svg/>") }],
    ["una PNG sin recodificar", { bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]) }],
    ["más de 8 MB", { bytes: Buffer.concat([FOTO, Buffer.alloc(8 * 1024 * 1024)]) }],
  ])("rechaza %s", async (_, mas) => {
    await expect(async () => hoja(1, 1, { docId: "c".repeat(24), ...mas })).rejects.toThrow();
    expect(await listPaperDocs(dentista, paciente)).toHaveLength(1);
  });

  it("guarda un Excel con su nombre, reconocido por el contenido; con macros u otra cosa, no", async () => {
    const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const libro = buildXlsx([{ name: "Hoja1", header: ["a"], rows: [["b"]] }]);
    const tipos = (t: string) => `<Types><Override PartName="/xl/workbook.xml" ContentType="${t}"/></Types>`;
    const paquete = (t: string, ...mas: string[]) => zip(["[Content_Types].xml", "xl/workbook.xml", ...mas].map((name) => ({ name, data: name.startsWith("[") ? tipos(t) : "x" })));
    const principal = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
    // .xls: cabecera OLE y entradas de directorio de 128 bytes.
    const ole = (...entradas: [string, number][]) => {
      const buf = Buffer.alloc(512 + 128 * entradas.length);
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(buf);
      entradas.forEach(([nombre, tipo], i) => {
        const p = 512 + 128 * i;
        buf.write(nombre, p, "utf16le");
        buf.writeUInt16LE((nombre.length + 1) * 2, p + 64);
        buf[p + 66] = tipo;
      });
      return buf;
    };
    expect(detectExcel(libro)).toBe(XLSX);
    expect(detectExcel(paquete(principal))).toBe(XLSX);
    expect(detectExcel(ole(["Root Entry", 5], ["Workbook", 2]))).toBe("application/vnd.ms-excel");
    for (const malo of [
      paquete("application/vnd.ms-excel.sheet.macroEnabled.main+xml"), // .xlsm aunque se llame .xlsx
      paquete(principal, "xl/vbaProject.bin"),
      paquete(principal, "xl/macrosheets/sheet1.xml"),
      zip([{ name: "[Content_Types].xml", data: tipos("x") }, { name: "word/document.xml", data: "x" }]),
      zip([{ name: "cualquiera.txt", data: "x" }]),
      Buffer.from("PK\u0003\u0004 roto"),
      ole(["Root Entry", 5], ["WordDocument", 2]),
      ole(["Root Entry", 5], ["Workbook", 2], ["_VBA_PROJECT_CUR", 1]),
      ole(["Root Entry", 5], ["EncryptedPackage", 2]),
      Buffer.from("a,b,c"),
    ]) expect(detectExcel(malo)).toBeNull();

    const doc = "d".repeat(24);
    await hoja(1, 2, { docId: doc, bytes: libro, name: "C:\\datos\\Cuentas 2019\u202e.exe.xlsm" });
    await hoja(2, 2, { docId: doc, bytes: ole(["Workbook", 2]), name: "viejo" });
    const paginas = await paperPages(dentista, paciente, doc);
    expect(paginas.map((p) => [p.mime, p.file_name])).toEqual([[XLSX, "Cuentas 2019.exe.xlsx"], ["application/vnd.ms-excel", "viejo.xls"]]);
    expect(Buffer.from((await readAttachment(dentista, paginas[0].id))!.content).equals(libro)).toBe(true);
    expect((await listPaperDocs(dentista, paciente)).find((d) => d.doc_id === doc)!.archivos).toBe("Cuentas 2019.exe.xlsx, viejo.xls");
    await expect(async () => hoja(1, 1, { docId: "e".repeat(24), bytes: Buffer.concat([libro, Buffer.alloc(8 * 1024 * 1024)]), name: "grande.xlsx" })).rejects.toThrow("8 MB");
    await expect(async () => hoja(1, 1, { docId: "e".repeat(24), bytes: paquete(principal, "xl/vbaProject.bin"), name: "libro.xlsx" })).rejects.toThrow("sin macros");
    // La galería de Archivos sigue igual: allí no entra Excel.
    await expect(async () => addAttachment(dentista, paciente, { kind: "documento", title: "", fromPatient: false, bytes: libro })).rejects.toThrow("Solo se aceptan fotos");
  });

  it("anular no borra: sale de la vista normal, queda con quién, cuándo y motivo, y no admite más hojas", async () => {
    const doc = "f".repeat(24);
    await hoja(1, 2, { docId: doc });
    await expect(async () => anularPapel(asistente, paciente, doc, "otro paciente")).rejects.toThrow("Solo el odontólogo");
    await expect(anularPapel(ajeno, paciente, doc, "otro paciente")).rejects.toThrow("no existe");
    await expect(anularPapel(dentista, otro, doc, "otro paciente")).rejects.toThrow("no existe");
    await expect(async () => anularPapel(dentista, paciente, doc, "  ")).rejects.toThrow("motivo");
    await anularPapel(dentista, paciente, doc, "Paciente equivocado");
    await expect(anularPapel(dentista, paciente, doc, "otra vez")).rejects.toThrow("ya está anulada");
    await expect(hoja(2, 2, { docId: doc })).rejects.toThrow("anulada");
    expect((await listPaperDocs(dentista, paciente)).map((d) => d.doc_id)).not.toContain(doc);
    expect(await listPaperDocs(dentista, paciente, true)).toMatchObject([{ doc_id: doc, motivo: "Paciente equivocado", anulada_por: "Dra Papel", hojas: 1 }]);
    expect((await paperPages(dentista, paciente, doc))[0]).toMatchObject({ motivo: "Paciente equivocado", anulada_por: "Dra Papel" });
    expect(await listPaperDocs(ajeno, paciente, true)).toEqual([]);
    await expect(listPaperDocs(asistente, paciente, true)).rejects.toThrow("Solo el odontólogo");
    expect((await misCargas(dentista, paciente)).filter((c) => c.anulada)).toHaveLength(1);
    expect(await sql("select detail from audit_log where action='papel_anulado' and entity_id=$1", [doc])).toEqual([{ detail: "Paciente equivocado" }]);
    // Ni los archivos ni la anulación se pueden borrar o cambiar.
    expect(await sql("select 1 from attachments where doc_id=$1", [doc])).toHaveLength(1);
    await expect(sql("delete from paper_voids where doc_id=$1", [doc])).rejects.toThrow();
    await expect(sql("update paper_voids set reason='x' where doc_id=$1", [doc])).rejects.toThrow();
  });

  it("va en el respaldo y se restaura igual", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "papel-"));
    const archivo = path.join(root, "copia.odb");
    const sal = newSalt();
    const clave = await deriveKey("respaldo-de-prueba-1", sal);
    await writeBackup(sql, archivo, clave, sal);
    await closeDb();
    await transaction((q) => restoreBackup(q, archivo, clave, readdirSync("migrations")));
    expect((await listPaperDocs(dentista, paciente)).find((d) => d.doc_id === DOC)).toMatchObject({ hojas: 3, total: 3, doc_date: "2019-03-05" });
    expect(await listPaperDocs(dentista, paciente, true)).toMatchObject([{ doc_id: "f".repeat(24), motivo: "Paciente equivocado" }]);
    const excel = await paperPages(dentista, paciente, "d".repeat(24));
    expect(excel.map((p) => p.file_name)).toEqual(["Cuentas 2019.exe.xlsx", "viejo.xls"]);
    expect(detectExcel((await readAttachment(dentista, excel[0].id))!.content)).not.toBeNull();
    rmSync(root, { recursive: true, force: true });
  }, 60_000);
});
