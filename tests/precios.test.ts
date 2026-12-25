import { beforeAll, describe, expect, it, vi } from "vitest";

const sesion = vi.hoisted(() => ({ token: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "odonto_sesion" && sesion.token ? { value: sesion.token } : undefined), set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRIGE ${u}`); }, notFound: () => { throw new Error("NO EXISTE"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { GET } from "@/app/api/precios/exportar/route";
import { guardarPreciosAction, leerPreciosAction } from "@/app/price-actions";
import { createSession, setupClinic, userBySession } from "@/lib/accounts";
import { addService, createCharge, listServices, removeService } from "@/lib/billing";
import type { User } from "@/lib/core";
import { sql } from "@/lib/db";
import { createPatient } from "@/lib/patients";
import { parseCsv, parseXlsx } from "@/lib/patient-io";
import { clave, filasDe, leerPrecio, monedaAjena, numeroCanonico, proponer, Renglon, revisar, textosDeMoneda } from "@/lib/precios";
import { exportarPrecios, guardarPrecios, leerLibro, PLANTILLA_PRECIOS, preciosCsv, preciosXlsx } from "@/lib/precios-io";
import { dateKey } from "@/lib/time";
import { buildXlsx } from "@/lib/xlsx";
import { zip } from "@/lib/zip";

const tabla = (...filas: string[][]): Renglon[] => filas.map((cells, i) => ({ line: i + 1, cells }));
const fila = (line: number, nombre: string, precio: string) => ({ line, nombre, precio });
const csv = (texto: string) => leerLibro(Buffer.from(texto, "utf8"), false)[0].filas!;
/** Lo mismo que hace la pantalla: columnas propuestas y filas de datos. */
const datosDe = (filas: Renglon[]) => filasDe(filas, proponer(filas));

describe("leer un precio", () => {
  it.each([
    ["25", 2500], ["25.5", 2550], ["25,5", 2550], ["25,50", 2550], ["25.00", 2500], [" 25 ", 2500], ["025", 2500],
    ["$25", 2500], ["25 $", 2500], ["$ 1.250,00", 125000], ["1,250.00", 125000], ["1.250,5", 125050], ["USD 30", 3000], ["usd30", 3000],
    ["US$ 30", 3000], ["30 USD", 3000], ["30 dólares", 3000], ["1 250,00", 125000], ["1 250", 125000], ["1250", 125000], ["1.000.000", 100000000],
  ])("«%s» → %i céntimos", (texto, cents) => expect(leerPrecio(texto)).toEqual({ cents }));

  it.each([
    ["1.250", [125000, 125]], ["1,250", [125000, 125]], ["$ 1.250", [125000, 125]], ["25.000", [2500000, 2500]], ["1.275", [127500]],
  ])("«%s» es ambigua", (texto, opciones) => expect(leerPrecio(texto)).toEqual({ opciones }));

  it.each([
    ["", "Sin precio."], ["   ", "Sin precio."], ["consultar", "no es un precio"], ["Gratis", "no es un precio"], ["$", "no es un precio"],
    ["20-30", "rango"], ["20 – 30", "rango"], ["$20 - $30", "rango"], ["20 a 30", "rango"], ["20 o 30", "rango"], ["25/30", "rango"],
    ["0", "cero"], ["0,00", "cero"], ["-5", "negativo"], ["-$5", "negativo"], ["$-5", "negativo"], ["(25,00)", "negativo"],
    ["Bs 500", "dólares"], ["Bs.500", "dólares"], ["500 bolívares", "dólares"], ["COP 50000", "dólares"], ["50.000 pesos", "dólares"],
    ["25,555", undefined], ["1,2500", "más de dos decimales"], ["1.125000", "más de dos decimales"], ["0,500", "más de dos decimales"],
    ["25 c/u", "no es un precio"], ["desde 30", "no es un precio"], ["1.2.3", "no es un precio"], ["1,250,00", "no es un precio"], ["10%", "no es un precio"],
    ["99999999999999999999", "demasiado grande"], ["2.000.000", "demasiado grande"],
  ])("«%s» queda fuera", (texto, motivo) => {
    const r = leerPrecio(texto);
    if (motivo) expect((r as { error: string }).error).toContain(motivo);
    else expect(r).toHaveProperty("opciones"); // «25,555» podría ser veinticinco mil
  });

  it("las celdas numéricas de Excel no son ambiguas", () => {
    expect(numeroCanonico("25")).toBe("25.00");
    expect(numeroCanonico("25.499999999999996")).toBe("25.50");
    expect(numeroCanonico("1250")).toBe("1250.00");
    expect(leerPrecio(numeroCanonico("1.25E+3"))).toEqual({ cents: 125000 });
    expect(leerPrecio(numeroCanonico("1.125"))).toEqual({ error: "«1.125000» tiene más de dos decimales." });
    expect(leerPrecio(numeroCanonico("-4"))).toEqual({ error: "El precio es negativo." });
  });
});

describe("encabezados y columnas", () => {
  it("salta títulos y filas vacías y reconoce sinónimos", () => {
    const filas = csv("Clínica Demo;\r\nLista de precios 2026;\r\n\r\nCódigo;Procedimiento;Costo\r\nA1;Consulta;20\r\nA2;Resina;45,50\r\n");
    expect(proponer(filas)).toEqual({ encabezado: 2, nombre: 1, precio: 2 });
    expect(datosDe(filas)).toEqual([fila(5, "Consulta", "20"), fila(6, "Resina", "45,50")]);
  });

  it.each([
    [["Tratamiento", "Precio USD"]], [["Servicio", "Valor"]], [["PROCEDIMIENTOS", "TARIFAS"]], [["Descripción", "$"]], [["Nombre del tratamiento", "Monto"]], [["Tratamiento", "USD"]],
  ])("%j", (cabecera) => expect(proponer(tabla(cabecera, ["Consulta", "20"]))).toEqual({ encabezado: 0, nombre: 0, precio: 1 }));

  it("un año o una fecha en el título de encima no tapa el encabezado", () => {
    const filas = tabla(["Actualizado", "46023.00"], ["Lista", "2026"], ["Tratamiento", "Precio"], ["Consulta", "20"]);
    expect(proponer(filas)).toEqual({ encabezado: 2, nombre: 0, precio: 1 });
    expect(datosDe(filas)).toEqual([fila(4, "Consulta", "20")]);
  });

  it("con dos columnas de precio propone la de dólares; prefiere «Tratamiento» a «Descripción»", () => {
    expect(proponer(tabla(["Descripción", "Tratamiento", "Precio Bs", "Precio USD"], ["x", "Consulta", "900", "20"]))).toEqual({ encabezado: 0, nombre: 1, precio: 3 });
  });

  it("sin encabezado propone por el contenido y no se salta ninguna fila", () => {
    const filas = tabla(["1", "Consulta", "$20"], ["2", "Limpieza dental", "consultar"], ["3", "Resina", "$45"]);
    const columnas = proponer(filas);
    expect(columnas).toEqual({ encabezado: -1, nombre: 1, precio: 2 });
    expect(filasDe(filas, columnas)).toHaveLength(3);
  });

  it("sin encabezado, una lista en bolívares igual propone esa columna como precio", () => {
    expect(proponer(tabla(["Consulta", "Bs 900"], ["Resina", "Bs 1200"]))).toEqual({ encabezado: -1, nombre: 0, precio: 1 });
  });

  it("un tratamiento llamado «Servicio…» debajo de los precios no pasa por encabezado", () => {
    expect(proponer(tabla(["Consulta", "20"], ["Servicio de urgencia", "consultar"])).encabezado).toBe(-1);
  });

  it("avisa si el título o la cabecera del precio hablan de otra moneda", () => {
    for (const filas of [tabla(["Tratamiento", "Precio Bs."], ["Consulta", "900"]), tabla(["Precios en pesos", ""], ["Tratamiento", "Precio"], ["Consulta", "900"]), tabla(["Tratamiento", "Valor (COP)"], ["Consulta", "900"])]) {
      expect(monedaAjena(textosDeMoneda(filas, proponer(filas)))).toBe(true);
    }
    const bien = tabla(["Tratamiento", "Precio USD", "Precio Bs"], ["Copia de radiografía", "20", "900"]);
    expect(monedaAjena(textosDeMoneda(bien, proponer(bien)))).toBe(false);
  });
});

describe("leer el archivo", () => {
  it("Excel real: celdas numéricas y de texto; la primera hoja con datos", () => {
    const libro = leerLibro(buildXlsx([
      { name: "Vacía", header: [], rows: [] },
      { name: "Precios", header: ["Tratamiento", "Precio"], rows: [["Consulta", 20], ["Corona", { money: 125000 }], ["Resina", "1.250"], ["Sellante", 1.125]] },
      { name: "Otra & más", header: ["a", "b"], rows: [["x", 1]] },
    ]), true);
    expect(libro.map((h) => h.nombre)).toEqual(["Precios", "Otra & más"]);
    expect(libro[0].filas!.map((f) => f.cells)).toEqual([["Tratamiento", "Precio"], ["Consulta", "20.00"], ["Corona", "1250.00"], ["Resina", "1.250"], ["Sellante", "1.125000"]]);
  });

  it("la lectura de pacientes no reescribe los números", () => {
    expect(parseXlsx(buildXlsx([{ name: "P", header: ["a"], rows: [[20]] }]))).toEqual([["a"], ["20"]]);
    expect(parseCsv("a;b\r\n\r\n1;2\r\n")).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("CSV con punto y coma, título encima con comas, coma decimal y número de fila real", () => {
    const filas = csv("Precios, enero, 2026\r\n\r\nTratamiento;Precio\r\n\r\nConsulta;20,00\r\n");
    expect(filas.map((f) => f.line)).toEqual([1, 3, 5]);
    expect(datosDe(filas)).toEqual([fila(5, "Consulta", "20,00")]);
  });

  it("CSV de Excel en Windows (windows-1252) conserva los acentos", () => {
    const bytes = Buffer.from("Descripción;Precio\r\nExtracción de cordal;60\r\nDiseño de sonrisa;300\r\n", "latin1");
    expect(datosDe(leerLibro(bytes, false)[0].filas!).map((f) => f.nombre)).toEqual(["Extracción de cordal", "Diseño de sonrisa"]);
  });

  it("CSV con comas o tabuladores", () => {
    expect(datosDe(csv('Tratamiento,Precio\n"Corona, zirconio","1,250.00"\n'))).toEqual([fila(2, "Corona, zirconio", "1,250.00")]);
    expect(datosDe(csv("Tratamiento\tPrecio\nConsulta\t20\n"))).toEqual([fila(2, "Consulta", "20")]);
  });

  it("topes y archivos malos", () => {
    const larga = "a;1\n".repeat(2001);
    expect(() => csv(larga)).toThrow("demasiadas filas");
    expect(csv("a;1\n".repeat(2000))).toHaveLength(2000);
    expect(() => csv("\r\n;\r\n")).toThrow("vacío");
    expect(() => leerLibro(Buffer.from("no soy un zip"), true)).toThrow("No pude leer");
  });
});

describe("vista previa", () => {
  const actuales = [
    { id: "a", name: "Limpieza  Dental", price_usd_cents: 3000 },
    { id: "b", name: "Extracción", price_usd_cents: 4000 },
    { id: "c", name: "Que no viene", price_usd_cents: 100 },
  ];

  it("separa nuevos, cambios, iguales y errores sin distinguir mayúsculas, acentos ni espacios", () => {
    const r = revisar([
      fila(2, "  limpieza   dental ", "35"), fila(3, "EXTRACCION", "$40,00"), fila(4, "Corona", "200"), fila(5, "Otra", "consultar"),
      fila(6, "", "10"), fila(7, "Sin cifra", ""), fila(8, "Ejemplo: Consulta", "20"),
    ], actuales);
    expect(r.cambian).toEqual([{ line: 2, nombre: "Limpieza  Dental", antes: 3000, cents: 3500, ids: ["a"] }]);
    expect(r.iguales).toEqual([{ line: 3, nombre: "Extracción", cents: 4000 }]);
    expect(r.nuevos).toEqual([{ line: 4, nombre: "Corona", cents: 20000 }]);
    expect(r.errores.map((e) => [e.line, e.motivo])).toEqual([
      [5, "«consultar» no es un precio."], [6, "Falta el nombre del tratamiento."], [7, "Sin precio."], [8, "Es una fila de ejemplo de la plantilla."],
    ]);
    expect(r.sinGuardar).toBe(4);
  });

  it("un repetido dentro del archivo se avisa y vale el último con precio", () => {
    const r = revisar([fila(2, "Corona", "100"), fila(3, "corona", "150"), fila(4, "CORONA", "200"), fila(5, "Corona", "consultar")], []);
    expect(r.nuevos).toEqual([{ line: 4, nombre: "CORONA", cents: 20000 }]);
    expect(r.repetidos).toEqual([{ line: 2, nombre: "Corona", usada: 4 }, { line: 3, nombre: "corona", usada: 4 }]);
  });

  it("lo ambiguo no se guarda hasta confirmarlo, y solo con una de sus dos lecturas", () => {
    const filas = [fila(2, "Corona", "1.250")];
    for (const elegidos of [{}, { "2": 999 }] as Record<string, number>[]) {
      const r = revisar(filas, [], elegidos);
      expect([r.nuevos.length, r.sinConfirmar, r.sinGuardar]).toEqual([0, 1, 1]);
    }
    expect(revisar(filas, [], { "2": 125000 }).nuevos[0].cents).toBe(125000);
    expect(revisar(filas, [], { "2": 125 }).nuevos[0].cents).toBe(125);
  });

  it("un nombre largo se corta como en la lista y vuelve a coincidir", () => {
    const largo = "x".repeat(100);
    expect(revisar([fila(2, largo, "1")], []).nuevos[0].nombre).toHaveLength(80);
    expect(revisar([fila(2, largo, "1")], [{ id: "a", name: "x".repeat(80), price_usd_cents: 100 }]).iguales).toHaveLength(1);
  });
});

describe("guardar y exportar", () => {
  const tokens: Record<string, string> = {};
  let dueno: User;
  let otro: User;
  let admin: User;
  const usuario = async (cuenta: string) => (await userBySession(tokens[cuenta]))!;
  const lista = async (u: User) => (await listServices(u)).map((s) => [s.name, s.price_usd_cents]);
  const importar = (u: User, filas: ReturnType<typeof fila>[], extra: Partial<Parameters<typeof guardarPrecios>[1]> = {}) =>
    guardarPrecios(u, { filas, elegidos: {}, textos: [], enDolares: false, ...extra });
  const vaciar = (u: User) => sql("delete from services where clinic_id=$1", [u.clinicId]);

  beforeAll(async () => {
    process.env.DATA_DIR = "memory";
    delete process.env.DEMO_MODE;
    delete process.env.DATABASE_URL;
    const id = await setupClinic("Consultorio Precios", "", { fullName: "Dra. Precios", username: "precios", password: "clave-larga-1" });
    const [{ clinic_id }] = await sql<{ clinic_id: string }>("select clinic_id from users where id=$1", [id]);
    await sql("insert into clinics (id, name) values ('cli_p','Otro consultorio')");
    tokens.dueno = await createSession(id);
    for (const [cuenta, clinica, rol] of [["admin", clinic_id, "admin"], ["asistencial", clinic_id, "asistencial"], ["asistente", clinic_id, "asistente"], ["otro", "cli_p", "odontologo"]]) {
      await sql("insert into users (id, clinic_id, username, full_name, password_hash, role) values ($1,$2,$1,$1,'x',$3)", [`p_${cuenta}`, clinica, rol]);
      tokens[cuenta] = await createSession(`p_${cuenta}`);
    }
    dueno = await usuario("dueno");
    otro = await usuario("otro");
    admin = await usuario("admin");
  }, 60_000);

  it("agrega y actualiza, no quita nada, no toca cobros y lo registra; el otro consultorio no cambia", async () => {
    await addService(dueno, "Limpieza", "30");
    await addService(dueno, "Que no viene", "10");
    await addService(otro, "Limpieza", "99");
    const paciente = await createPatient(dueno, { full_name: "Paciente Inventado" });
    await createCharge(dueno, { patientId: paciente, date: dateKey(), rate: "100", items: [{ name: "Limpieza", usd: "30" }] });
    const cobros = async () => JSON.stringify(await sql("select * from charges order by id"));
    const antes = await cobros();

    const r = await importar(admin, [fila(2, "limpieza", "35"), fila(3, "Corona", "1.250"), fila(4, "Resina", "45,50"), fila(5, "Rayos", "consultar")], { elegidos: { "3": 125000 } });
    expect(r).toEqual({ agregados: 2, actualizados: 1, sinGuardar: 1 });
    expect(await lista(dueno)).toEqual([["Corona", 125000], ["Limpieza", 3500], ["Que no viene", 1000], ["Resina", 4550]]);
    expect(await lista(otro)).toEqual([["Limpieza", 9900]]);
    expect(await cobros()).toBe(antes);
    const registro = await sql<{ user_id: string; detail: string }>("select user_id, detail from audit_log where action='importar_precios' and clinic_id=$1", [dueno.clinicId]);
    expect(registro).toEqual([{ user_id: "p_admin", detail: "2 agregados, 1 actualizados" }]);
  });

  it("dos envíos seguidos o a la vez no duplican", async () => {
    await vaciar(dueno);
    const filas = [fila(2, "Consulta", "20"), fila(3, "Corona", "200")];
    const [uno, dos] = await Promise.all([importar(dueno, filas), importar(dueno, filas)]);
    expect([uno.agregados, dos.agregados].sort()).toEqual([0, 2]);
    expect(await importar(dueno, filas)).toEqual({ agregados: 0, actualizados: 0, sinGuardar: 0 });
    expect(await lista(dueno)).toEqual([["Consulta", 2000], ["Corona", 20000]]);
  });

  it("un tratamiento quitado vuelve como nuevo", async () => {
    const [primero] = await listServices(dueno);
    await removeService(dueno, primero.id);
    expect((await importar(dueno, [fila(2, primero.name, "20")])).agregados).toBe(1);
  });

  it("con otra moneda exige confirmar que son dólares", async () => {
    expect(() => importar(dueno, [fila(2, "Consulta", "900")], { textos: ["Precio Bs"] })).toThrow("dólares");
    expect((await importar(dueno, [fila(2, "Consulta", "20")], { textos: ["Precio Bs"], enDolares: true })).actualizados).toBe(0);
  });

  it.each(["asistencial", "asistente"])("%s no importa ni exporta", async (cuenta) => {
    const u = await usuario(cuenta);
    const antes = await lista(dueno);
    expect(() => importar(u, [fila(2, "Colada", "1")])).toThrow("Solo el odontólogo");
    await expect(exportarPrecios(u)).rejects.toThrow("Solo el odontólogo");
    sesion.token = tokens[cuenta];
    for (const q of ["formato=excel", "formato=csv", "formato=csv&plantilla=1"]) expect((await GET(new Request(`http://x/api?${q}`))).status).toBe(403);
    await expect(guardarPreciosAction({}, new FormData())).rejects.toThrow("REDIRIGE /pacientes");
    await expect(leerPreciosAction({}, new FormData())).rejects.toThrow("REDIRIGE /pacientes");
    expect(await lista(dueno)).toEqual(antes);
    sesion.token = "";
    expect((await GET(new Request("http://x/api?formato=csv"))).status).toBe(401);
  });

  it.each(["excel", "csv"])("lo exportado en %s se importa sin cambios: todo «igual»", async (formato) => {
    await vaciar(dueno);
    for (const [n, p] of [["=Promo 2x1", "10"], ["+ Blanqueamiento", "80"], ["-Descuento especial", "5"], ['Corona "zirconio"; molar', "1250"], ["Extracción,  simple", "25,5"], ["@Control", "1.000"], ["Consulta", "20"]]) {
      await addService(dueno, n, p);
    }
    sesion.token = tokens.dueno;
    const respuesta = await GET(new Request(`http://x/api?formato=${formato}`));
    expect(respuesta.headers.get("content-disposition")).toContain(`precios-${dateKey()}.${formato === "excel" ? "xlsx" : "csv"}`);
    const bytes = Buffer.from(await respuesta.arrayBuffer());
    const filas = leerLibro(bytes, formato === "excel")[0].filas!;
    expect(filas[0].cells).toEqual(["Tratamiento", "Precio USD"]);
    expect(filas.map((f) => f.cells[0])).toContain("'=Promo 2x1"); // protegido contra fórmulas
    const r = revisar(datosDe(filas), await listServices(dueno));
    expect([r.iguales.length, r.nuevos.length, r.cambian.length, r.errores.length, r.dudosas.length]).toEqual([7, 0, 0, 0, 0]);
    expect(monedaAjena(textosDeMoneda(filas, proponer(filas)))).toBe(false);
  });

  it("exportar es solo del consultorio propio y queda registrado", async () => {
    expect((await exportarPrecios(otro)).map((s) => s.name)).toEqual(["Limpieza"]);
    expect(await sql("select detail from audit_log where action='exportar_precios' and clinic_id='cli_p'")).toEqual([{ detail: "1" }]);
  });

  it("la plantilla trae ejemplos que no se guardan si se sube tal cual", () => {
    for (const [bytes, xlsx] of [[preciosXlsx(PLANTILLA_PRECIOS), true], [Buffer.from(preciosCsv(PLANTILLA_PRECIOS)), false]] as const) {
      const filas = leerLibro(bytes, xlsx)[0].filas!;
      expect(filas[0].cells).toEqual(["Tratamiento", "Precio USD"]);
      const r = revisar(datosDe(filas), []);
      expect([r.errores.length, r.nuevos.length]).toEqual([3, 0]);
    }
  });

  it("las acciones: leer el archivo y guardar con datos que el servidor revisa de nuevo", async () => {
    await vaciar(dueno);
    sesion.token = tokens.dueno;
    const archivo = (nombre: string, texto: string) => {
      const f = new FormData();
      f.set("file", new File([texto], nombre));
      return f;
    };
    expect((await leerPreciosAction({}, archivo("p.csv", "Tratamiento;Precio\nConsulta;20"))).libro?.hojas[0].filas).toHaveLength(2);
    expect((await leerPreciosAction({}, archivo("p.pdf", "x"))).error).toContain(".xlsx o .csv");
    expect((await leerPreciosAction({}, new FormData())).error).toContain("Seleccione");

    const datos = (valor: unknown) => {
      const f = new FormData();
      f.set("datos", typeof valor === "string" ? valor : JSON.stringify(valor));
      return f;
    };
    for (const malo of ["no es json", "null", { filas: "x" }, { filas: [{ line: 1.5, nombre: "a", precio: "1" }], elegidos: {}, textos: [] }, { filas: [{ line: 2, nombre: 5, precio: "1" }], elegidos: {}, textos: [] }]) {
      expect((await guardarPreciosAction({}, datos(malo))).error).toContain("no son válidos");
    }
    // La pantalla no manda cifras ya leídas: el servidor las lee y descarta las malas.
    const hecho = await guardarPreciosAction({}, datos({ filas: [fila(2, "Consulta", "20"), fila(3, "Mala", "-4")], elegidos: {}, textos: [], enDolares: false }));
    expect(hecho).toEqual({ hecho: "1 agregado, 0 actualizados, 1 fila sin guardar" });
    expect(await lista(dueno)).toEqual([["Consulta", 2000]]);
  });

  it("clave: sin mayúsculas, acentos ni espacios repetidos", () => expect(clave("  Extracción   SIMPLE ")).toBe("extraccion simple"));
});

describe("«Ref» son dólares", () => {
  it.each([
    ["Ref 30", 3000], ["REF. 30", 3000], ["30 ref", 3000], ["30ref", 3000], ["REF30", 3000], ["Ref: 30", 3000], ["Ref. 1.250,00", 125000], ["$30 Ref.", 3000],
  ])("«%s»", (texto, cents) => expect(leerPrecio(texto)).toEqual({ cents }));

  it("no convierte en precio lo que no lo es", () => {
    for (const texto of ["Ref", "REF-001", "Referencia 30", "#REF!", "Ref 20-30"]) expect(leerPrecio(texto), texto).toHaveProperty("error");
    expect(monedaAjena(["Precio Ref", "Ref", "Precios en REF"])).toBe(false);
  });

  it.each([["Ref"], ["REF."], ["Precio Ref"], ["Ref USD"]])("cabecera «%s»", (cabecera) => {
    expect(proponer(tabla(["Tratamiento", cabecera], ["Consulta", "20"], ["Resina", "45"]))).toEqual({ encabezado: 0, nombre: 0, precio: 1 });
  });

  it("«Precio Ref» gana a «Precio Bs»", () => {
    expect(proponer(tabla(["Tratamiento", "Precio Bs", "Precio Ref"], ["Consulta", "900", "20"])).precio).toBe(2);
  });

  it.each([
    ["códigos con letras", tabla(["Ref", "Tratamiento", "Cuánto"], ["P-001", "Consulta", "20"], ["P-002", "Resina", "45"]), 2],
    ["numeración", tabla(["Ref", "Tratamiento", "Cuánto"], ["1", "Consulta", "20"], ["2", "Resina", "45"]), 2],
    ["códigos con ceros delante", tabla(["Ref", "Tratamiento", "Cuánto"], ["0012", "Consulta", "20"], ["0040", "Resina", "45"]), 2],
    ["códigos numéricos y otra columna con céntimos", tabla(["Ref", "Tratamiento", "Cuánto"], ["4410.00", "Consulta", "15.50"], ["5120.00", "Resina", "90.00"]), 2],
    ["códigos numéricos y otra columna con «$»", tabla(["Ref", "Tratamiento", "Cuánto"], ["4410", "Consulta", "$20"], ["5120", "Resina", "$45"]), 2],
    ["códigos y una columna «Precio»", tabla(["Ref", "Tratamiento", "Precio"], ["4410", "Consulta", "20"], ["5120", "Resina", "45"]), 2],
    ["precios, sin otra mejor", tabla(["Ref", "Tratamiento", "Minutos"], ["25", "Consulta", "30"], ["40", "Resina", "60"]), 0],
  ])("«Ref» con %s", (_, filas, precio) => expect(proponer(filas)).toEqual({ encabezado: 0, nombre: 1, precio }));
});

describe("formato de celda en otra moneda y hojas ocultas", () => {
  /** Un libro mínimo con un estilo por cada formato: la celda B2 usa el primero y B3 el segundo. */
  const libro = (formatos: string[], estado = "") => zip([
    { name: "xl/workbook.xml", data: `<workbook><sheets><sheet name="Vieja" sheetId="1" state="hidden" r:id="rId1"/><sheet name="Lista" sheetId="2"${estado} r:id="rId2"/></sheets></workbook>` },
    { name: "xl/_rels/workbook.xml.rels", data: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>' },
    { name: "xl/styles.xml", data: `<styleSheet><numFmts>${formatos.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${f.replace(/"/g, "&quot;")}"/>`).join("")}</numFmts><cellStyleXfs><xf numFmtId="0"/></cellStyleXfs><cellXfs><xf numFmtId="0"/>${formatos.map((_, i) => `<xf numFmtId="${164 + i}"><alignment/></xf>`).join("")}</cellXfs></styleSheet>` },
    { name: "xl/worksheets/sheet1.xml", data: '<worksheet><sheetData><row r="1"><c r="A1" t="str"><v>Oculta</v></c></row></sheetData></worksheet>' },
    { name: "xl/worksheets/sheet2.xml", data: `<worksheet><sheetData><row r="1"><c r="A1" t="str"><v>Tratamiento</v></c><c r="B1" t="str"><v>Precio</v></c></row>${formatos.map((_, i) => `<row r="${i + 2}"><c r="A${i + 2}" t="str"><v>T${i}</v></c><c r="B${i + 2}" s="${i + 1}"><f>10*2</f><v>20</v></c></row>`).join("")}</sheetData></worksheet>` },
  ]);
  const avisa = (formato: string) => {
    const hojas = leerLibro(libro([formato]), true);
    expect(hojas.map((h) => h.nombre)).toEqual(["Lista"]);
    const filas = hojas[0].filas!;
    expect(revisar(datosDe(filas), []).nuevos[0].cents).toBe(2000);
    return monedaAjena(textosDeMoneda(filas, proponer(filas)));
  };

  it.each([
    "[$Bs.S-200A]\\ #,##0.00", '"Bs." #,##0.00', "#,##0\\ \\B\\s", "[$VES] #,##0", '"COP" #,##0', "[$$-240A]\\ #,##0", "[$$-es-CO] #,##0", "#,##0.00\\ [$€-C0A]", '"€"#,##0', "[$£-809]#,##0.00", "[$Bs.-200A]#,##0.00;[Red]\\-[$Bs.-200A]#,##0.00",
  ])("«%s» avisa", (formato) => expect(avisa(formato)).toBe(true));

  it.each(['"$"#,##0.00', "[$$-409]#,##0.00", "[$USD] #,##0.00", "[$US$-540A]#,##0.00", "#,##0.00", "[$-409]d-mmm-yy", "hh:mm:ss", '"Ref" #,##0', '#,##0 "min"', "0%", '_("$"* #,##0.00_)'])(
    "«%s» no avisa", (formato) => expect(avisa(formato)).toBe(false),
  );
});

describe("agregar a mano", () => {
  it("no repite un nombre, ni a la vez que una importación", async () => {
    const [{ id }] = await sql<{ id: string }>("select id from users where username='precios'");
    const dueno = (await userBySession(await createSession(id)))!;
    await sql("delete from services where clinic_id=$1", [dueno.clinicId]);
    await addService(dueno, "Extracción simple", "40");
    await expect(addService(dueno, "  EXTRACCION   simple ", "50")).rejects.toThrow("«Extracción simple» ya está en la lista (USD 40,00)");
    const [a] = await Promise.allSettled([addService(dueno, "Corona", "200"), guardarPrecios(dueno, { filas: [fila(2, "corona", "200")], elegidos: {}, textos: [], enDolares: false })]);
    expect((await listServices(dueno)).map((s) => clave(s.name))).toEqual(["corona", "extraccion simple"]);
    expect(a.status).toBe("fulfilled");
    const [quitar] = await listServices(dueno);
    await removeService(dueno, quitar.id);
    await addService(dueno, "Corona", "210"); // quitado, se puede volver a agregar
  });
});
