import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { agregar, filtrar, lineaVacia, porNombre, quitar, textoGuardar, totalCents, veces } from "@/lib/lista-precios";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: () => {}, useRouter: () => ({ refresh: () => {} }) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }), headers: async () => new Headers() }));

const ordenar = (...nombres: string[]) => nombres.map((name) => ({ name })).sort(porNombre).map((s) => s.name);

describe("orden de la lista", () => {
  it("tildes, mayúsculas y ñ no alteran el alfabeto", () => {
    expect(ordenar("Zirconio", "ortodoncia", "Ñandú", "Ápice", "Ortopantomografía", "Nitrato", "Órtesis", "Óxido", "Aplicación", "apósito", "Endodoncia", "Empaste"))
      .toEqual(["Ápice", "Aplicación", "apósito", "Empaste", "Endodoncia", "Nitrato", "Ñandú", "Órtesis", "ortodoncia", "Ortopantomografía", "Óxido", "Zirconio"]);
  });
});

describe("buscar", () => {
  const items = ["Aplicación de flúor", "Exodoncia simple", "Resina simple"].map((texto) => ({ texto }));
  it.each([["FLUOR", 1], ["  simple ", 2], ["", 3], ["corona", 0]])("«%s» → %i", (busca, n) => expect(filtrar(items, busca)).toHaveLength(n));
});

describe("líneas del cobro", () => {
  it("agregar dos veces, quitar y total", () => {
    let l = agregar(lineaVacia(), "Resina", "35,00"); // rellena la línea vacía
    expect(l).toHaveLength(1);
    l = agregar(agregar(l, "Resina", "35,00"), "Flúor", "12,00");
    expect([l.length, veces(l, "Resina"), totalCents(l)]).toEqual([3, 2, 8200]);
    expect(new Set(l.map((x) => x.key)).size).toBe(3);
    l = quitar(l, l[1].key);
    expect([l.map((x) => x.name), veces(l, "Resina"), totalCents(l)]).toEqual([["Resina", "Flúor"], 1, 4700]);
  });

  it("quitar la última deja una línea vacía donde escribir", () => {
    const l = agregar(lineaVacia(), "Resina", "35,00");
    const vacia = quitar(l, l[0].key);
    expect(vacia).toHaveLength(1);
    expect([vacia[0].name, vacia[0].usd, totalCents(vacia)]).toEqual(["", "", 0]);
    expect(vacia[0].key).not.toBe(l[0].key); // el campo se vuelve a montar, limpio
    expect(agregar(vacia, "Flúor", "12,00")).toHaveLength(1);
  });
});

describe("pantallas", () => {
  let ChargeForm: typeof import("@/components/ChargeForm").default;
  beforeAll(async () => { ChargeForm = (await import("@/components/ChargeForm")).default; });

  const html = (n: number) => renderToStaticMarkup(createElement(ChargeForm, {
    action: async () => ({}), patientId: "p", today: "2026-12-25", tasa: { valor: "500" } as never,
    services: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, name: `Tratamiento ${i}`, price_usd_cents: 1250 })),
    bill: { name: "x", id: "", address: "" }, medicos: [], medico: null,
  }));

  it("con pocos: una fila por tratamiento, sin buscador ni «Quitar» en la línea vacía", () => {
    const h = html(6);
    expect(h.match(/class="precio"/g)).toHaveLength(6);
    expect(h).toContain('<span class="nombre">Tratamiento 0</span><span class="cifra">USD 12,50</span>');
    expect(h).not.toContain("Buscar tratamiento");
    expect(h).not.toContain(">Quitar<");
    expect(h).toContain(">Guardar cobro</button>");
  });

  it("con muchos: buscador y recuadro con desplazamiento propio", () => {
    const h = html(34);
    expect(h).toContain('aria-label="Buscar tratamiento"');
    expect(h).toContain('class="precios larga"');
  });
});

// El botón y el servidor: cada caso se guarda de verdad y el saldo tiene que ser el que decía el botón.
describe("texto del botón de cobro", () => {
  let dueno: import("@/lib/core").User;
  let paciente = "";
  beforeAll(async () => {
    process.env.DATA_DIR = "memory";
    delete process.env.DEMO_MODE;
    delete process.env.DATABASE_URL;
    const { setupClinic, createSession, userBySession } = await import("@/lib/accounts");
    const id = await setupClinic("Consultorio Botón", "", { fullName: "Dra. Botón", username: "boton", password: "clave-larga-1" });
    dueno = (await userBySession(await createSession(id)))!;
    paciente = await (await import("@/lib/patients")).createPatient(dueno, { full_name: "Paciente Inventado" });
  });

  const lineas = agregar(agregar(lineaVacia(), "Corona", "100,00"), "Endodoncia", "120,00"); // USD 220,00
  const TASA = "948,4638"; // USD 220,00 = Bs. 208.662,04
  const saldoReal = async (method: string, amount: string) => {
    const { createCharge, getCharge, balanceOf } = await import("@/lib/billing");
    const id = await createCharge(dueno, { patientId: paciente, rate: TASA, items: lineas, payment: { method, amount, rate: TASA } });
    return balanceOf((await getCharge(dueno, id))!);
  };

  it.each([
    ["completo en USD", "zelle", "220", 0, "Guardar cobro pagado"],
    ["parcial", "efectivo_usd", "100", 12000, "Guardar con abono, quedan debiendo USD 120,00"],
    ["vacío", "efectivo_usd", "  ", 22000, "Guardar sin pago, quedan debiendo USD 220,00"],
    ["Bs. exactos («Todo»)", "pago_movil", "208662,04", 0, "Guardar cobro pagado"],
    ["Bs. 10 menos: es redondeo", "pago_movil", "208652,04", 0, "Guardar cobro pagado"],
    ["Bs. 30 menos: ya queda saldo", "pago_movil", "208632,04", 3, "Guardar con abono, quedan debiendo USD 0,03"],
    ["2 céntimos menos: es redondeo", "zelle", "219,98", 0, "Guardar cobro pagado"],
    ["3 céntimos menos", "zelle", "219,97", 3, "Guardar con abono, quedan debiendo USD 0,03"],
    ["6 céntimos de más: el servidor lo acepta", "zelle", "220,06", 0, "Guardar cobro pagado"],
  ])("%s", async (_, method, amount, saldo, texto) => {
    expect(textoGuardar(lineas, { method, amount }, TASA)).toBe(texto);
    expect(await saldoReal(method, amount)).toBe(saldo);
  });

  it.each([["zelle", "220,07"], ["zelle", "500"], ["pago_movil", "210000"], ["zelle", "abc"], ["zelle", "0"]])(
    "mayor que el total o monto inválido (%s %s): «Guardar cobro», y el servidor avisa", async (method, amount) => {
      expect(textoGuardar(lineas, { method, amount }, TASA)).toBe("Guardar cobro");
      await expect(saldoReal(method, amount)).rejects.toThrow(/supera el saldo|no es válido/);
    });

  it("sin conceptos o con uno a medias, y en Bs. sin tasa: el texto de siempre", () => {
    const pago = { method: "zelle", amount: "" };
    expect(textoGuardar(lineaVacia(), pago, TASA)).toBe("Guardar cobro");
    expect(textoGuardar([{ key: 1, name: "Corona", usd: "" }], pago, TASA)).toBe("Guardar cobro");
    expect(textoGuardar([...lineas, { key: 9, name: "", usd: "5" }], pago, TASA)).toBe("Guardar cobro");
    expect(textoGuardar(lineas, { method: "pago_movil", amount: "100" }, "")).toBe("Guardar cobro");
    // Una línea suelta vacía no estorba: el servidor la descarta.
    expect(textoGuardar([...lineas, { key: 9, name: "", usd: "" }], pago, TASA)).toBe("Guardar sin pago, quedan debiendo USD 220,00");
  });
});
