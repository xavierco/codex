import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addAssistant, login, setupClinic, userBySession } from "@/lib/accounts";
import { buildXlsx } from "@/lib/xlsx";
import { zip } from "@/lib/zip";
import type { User } from "@/lib/core";
import { UserError } from "@/lib/core";
import { closeDb, sql, transaction } from "@/lib/db";
import { createPatient, insertPatient } from "@/lib/patients";
import {
  commitImport, exportPatients, exportRows, exportSheet, ImportRow, mapRows, parseCsv, parseXlsx, previewImport, toCsv,
} from "@/lib/patient-io";

let dentist: User;
let assistant: User;

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  const password = "clave-de-prueba-1";
  await setupClinic("Consultorio Import", "", { fullName: "Dra Importa", username: "dra", password });
  dentist = (await userBySession(await login("dra", password)))!;
  await addAssistant(dentist, { fullName: "Asistente Importa", username: "asis", password });
  await sql("update users set must_change=false where username='asis'"); // ya cambió la inicial
  assistant = (await userBySession(await login("asis", password)))!;
}, 60_000);

afterAll(async () => {
  await closeDb();
});

describe("CSV", () => {
  it("ida y vuelta con acentos, comillas, punto y coma y saltos de línea", () => {
    const header = ["Nombre completo", "Dirección"];
    const rows = [
      ['Ñandú "Pepe"; López', "Av. Bolívar, casa 3"],
      ["Línea1\nLínea2", "Calle\r\nNueva"],
    ];
    const text = toCsv(header, rows);
    expect(text.startsWith("﻿")).toBe(true);
    expect(text.split("\r\n")[0]).toBe("﻿Nombre completo;Dirección");
    expect(parseCsv(text)).toEqual([header, ...rows]);
  });

  it("protege contra inyección de fórmulas y conserva números con signo", () => {
    const text = toCsv(["a"], [["=1+1", "@x", "\tt", "+5", "-abc", "-12", "normal", "+"]]);
    expect(parseCsv(text)[1]).toEqual(["'=1+1", "'@x", "'\tt", "+5", "'-abc", "-12", "normal", "'+"]);
  });

  it("detecta el delimitador por la primera línea y quita el BOM", () => {
    expect(parseCsv("﻿a,b\n1,2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseCsv("a\tb\r\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("ignora filas totalmente vacías", () => {
    expect(parseCsv("a;b\r\n\r\n;\r\n1;2\r\n")).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("la hoja exportada aplica la misma protección", () => {
    const sheet = exportSheet([["=HYPERLINK()", "ok"]]);
    expect(sheet.name).toBe("Pacientes");
    expect(sheet.rows[0][0]).toBe("'=HYPERLINK()");
    expect(sheet.header).toHaveLength(10);
  });
});

describe("XLSX", () => {
  it("lee un archivo hecho con buildXlsx", () => {
    const buffer = buildXlsx([
      { name: "Pacientes", header: ["Nombre completo", "Número"], rows: [["Ana Pérez & <Co>", 12345678], ["=x", null]] },
    ]);
    expect(parseXlsx(buffer)).toEqual([
      ["Nombre completo", "Número"],
      ["Ana Pérez & <Co>", "12345678"],
      ["=x", ""],
    ]);
  });

  it("lee celdas con cadenas compartidas, t=s, y entidades", () => {
    const buffer = zip([
      { name: "xl/workbook.xml", data: '<workbook><sheets><sheet name="H" sheetId="1" r:id="rId9"/></sheets></workbook>' },
      {
        name: "xl/_rels/workbook.xml.rels",
        data: '<Relationships><Relationship Id="rId9" Type="x" Target="/xl/hojas/primera.xml"/></Relationships>',
      },
      { name: "xl/sharedStrings.xml", data: "<sst><si><t>Nombre completo</t></si><si><r><t>Ana &amp; </t></r><r><t>Luis</t></r></si></sst>" },
      {
        name: "xl/hojas/primera.xml",
        data: '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="2"><c r="C2" t="s"><v>1</v></c><c r="D2" t="inlineStr"><is><t>x&lt;y</t></is></c></row></sheetData></worksheet>',
      },
    ]);
    expect(parseXlsx(buffer)).toEqual([
      ["Nombre completo", "", "", ""],
      ["", "", "Ana & Luis", "x<y"],
    ]);
  });

  it("rechaza archivos de más de 2 MB y datos que no son un zip", () => {
    expect(() => parseXlsx(Buffer.alloc(2 * 1024 * 1024 + 1))).toThrow(UserError);
    expect(() => parseXlsx(Buffer.from("hola, esto no es un xlsx"))).toThrow(UserError);
  });
});

describe("mapRows", () => {
  it("reconoce cabeceras alternativas, cédula con prefijo, fecha serial y DD/MM/AAAA", () => {
    const rows = mapRows([
      ["Paciente", "Cédula", "Fecha nac", "Celular", "Email"],
      ["Ana Pérez", "V-12345678", "25569", "0414-1234567", "ana@example.com"],
      ["", "", "", "", ""],
      ["Luis Gómez", "V12345679", "15/03/1990", "0412-7654321", ""],
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0].line).toBe(2);
    expect(rows[0].input).toMatchObject({
      full_name: "Ana Pérez",
      id_type: "V",
      id_number: "12345678",
      birth_date: "1970-01-01",
      phone: "0414-1234567",
      email: "ana@example.com",
    });
    expect(rows[1].line).toBe(4);
    expect(rows[1].input).toMatchObject({ id_type: "V", id_number: "12345679", birth_date: "1990-03-15" });
  });

  it("usa la plantilla oficial de cabeceras con paréntesis", () => {
    const [row] = mapRows([
      ["Nombre completo", "Tipo de documento (V/E/P)", "Número de documento", "Fecha de nacimiento (AAAA-MM-DD)", "Sexo (F/M)", "Teléfono del representante"],
      ["Pedro Niño", "E", "123456", "2015-05-01", "m", "0424-1112233"],
    ]);
    expect(row.input).toMatchObject({ full_name: "Pedro Niño", id_type: "E", id_number: "123456", birth_date: "2015-05-01", sex: "M", guardian_phone: "0424-1112233" });
  });

  it("exige la columna del nombre", () => {
    expect(() => mapRows([["Cédula", "Teléfono"], ["12345678", "0414-1234567"]])).toThrow(/No encuentro la columna «Nombre completo»/);
  });

  it("limita a 2000 filas de datos", () => {
    const table = [["Nombre"], ...Array.from({ length: 2001 }, (_, i) => [`Paciente ${i}`])];
    expect(() => mapRows(table)).toThrow(UserError);
    expect(mapRows(table.slice(0, 2001))).toHaveLength(2000);
  });
});

describe("importación", () => {
  const input = (name: string, idNumber?: string, extra: Record<string, string> = {}) => ({
    full_name: name,
    id_type: idNumber ? "V" : undefined,
    id_number: idNumber,
    ...extra,
  });

  let rows: ImportRow[];

  beforeAll(async () => {
    await createPatient(dentist, input("Pedro Original", "11111111", { phone: "0414-1111111" }));
    await transaction((query) => insertPatient(query, dentist, input("Provisional Sin Ficha"), true));
    rows = [
      { line: 2, input: input("Al") },
      { line: 3, input: input("Pedro Sobrescrito", "11111111", { phone: "0412-9999999" }) },
      { line: 4, input: input("Luisa Nueva", "22222222", { phone: "0412-7654321", whatsapp_opt_in: "1" as never }) },
    ];
  });

  it("la vista previa cuenta sin escribir nada", async () => {
    const preview = await previewImport(dentist, rows);
    expect(preview.counts).toEqual({ nuevo: 1, existe: 1, error: 1 });
    expect(preview.items.map((i) => i.status)).toEqual(["error", "existe", "nuevo"]);
    expect(preview.items[0].line).toBe(2);
    const written = await sql<{ n: number }>("select count(*)::int as n from patients where full_name='Luisa Nueva'");
    expect(written[0].n).toBe(0);
  });

  it("un asistente no puede importar", async () => {
    await expect(commitImport(assistant, rows)).rejects.toThrow(UserError);
  });

  it("el odontólogo importa solo las nuevas y no sobrescribe nada", async () => {
    const result = await commitImport(dentist, rows);
    expect(result.counts).toEqual({ nuevo: 1, existe: 1, error: 1 });

    const original = await sql<{ full_name: string; phone: string; whatsapp_opt_in: boolean | null }>(
      "select full_name, phone, whatsapp_opt_in from patients where id_number='11111111'",
    );
    expect(original).toEqual([{ full_name: "Pedro Original", phone: "+584141111111", whatsapp_opt_in: null }]);

    const nueva = await sql<{ full_name: string; phone: string; whatsapp_opt_in: boolean | null; provisional: boolean }>(
      "select full_name, phone, whatsapp_opt_in, provisional from patients where id_number='22222222'",
    );
    expect(nueva).toEqual([{ full_name: "Luisa Nueva", phone: "+584127654321", whatsapp_opt_in: null, provisional: false }]);

    const audit = await sql<{ detail: string }>("select detail from audit_log where action='importar_pacientes' order by seq desc limit 1");
    expect(audit).toEqual([{ detail: "1" }]);
  });

  it("repetir la importación no crea duplicados", async () => {
    const again = await commitImport(dentist, rows);
    expect(again.counts).toEqual({ nuevo: 0, existe: 2, error: 1 });
  });

  it("la exportación omite provisionales y devuelve diez columnas", async () => {
    const exported = await exportRows(dentist);
    expect(exported.every((row) => row.length === 10)).toBe(true);
    expect(exported.some((row) => row[0] === "Provisional Sin Ficha")).toBe(false);
    expect(exported.find((row) => row[2] === "22222222")?.[5]).toBe("0412-7654321");
  });
});

describe("exportPatients", () => {
  it("rechaza al asistente y no deja auditoría", async () => {
    const before = await sql("select seq from audit_log where action = 'exportar_pacientes'");
    await expect(exportPatients(assistant)).rejects.toThrow(UserError);
    const after = await sql("select seq from audit_log where action = 'exportar_pacientes'");
    expect(after.length).toBe(before.length);
  });

  it("el odontólogo obtiene las filas y la exportación queda auditada", async () => {
    const rows = await exportPatients(dentist);
    expect(rows).toEqual(await exportRows(dentist));
    expect(rows.length).toBeGreaterThan(0);
    const log = await sql<{ entity: string; entity_id: string; user_id: string; detail: string }>(
      "select entity, entity_id, user_id, detail from audit_log where action = 'exportar_pacientes'",
    );
    expect(log.length).toBeGreaterThan(0);
    expect(log.at(-1)).toMatchObject({ entity: "patient", entity_id: "", user_id: dentist.id, detail: String(rows.length) });
  });
});
