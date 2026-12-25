/** La hoja que se imprime de un cobro y el pie al imprimir. */
import { createElement, type ReactNode } from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const sesion = vi.hoisted(() => ({ token: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "odonto_sesion" ? { value: sesion.token } : undefined), set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRIGE ${u}`); }, notFound: () => {}, usePathname: () => "/caja", useRouter: () => ({}) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import ChargePage from "@/app/(app)/caja/cobros/[id]/page";
import SiteFooter from "@/components/SiteFooter";
import { createSession, setupClinic, userBySession } from "@/lib/accounts";
import { createCharge, recordInvoice, voidRecord } from "@/lib/billing";
import type { User } from "@/lib/core";
import { addDoctor } from "@/lib/doctors";
import { closeDb, sql } from "@/lib/db";
import { saveLogo } from "@/lib/logo";
import { createPatient } from "@/lib/patients";

let dueno: User, paciente = "";
async function texto(el: ReactNode) {
  const stream = await renderToReadableStream(el);
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!-- -->/g, "");
}
/** Solo lo que sale en el papel. */
const hoja = async (id: string) => {
  const html = await texto(await ChargePage({ params: Promise.resolve({ id }) }));
  return /<div class="solo-print comprobante">.*?<p class="comp-pie">.*?<\/p><\/div>/s.exec(html)![0];
};
const cobro = async (pago?: string, doctorId?: string) => createCharge(dueno, {
  patientId: paciente, rate: "950", doctorId, items: [{ name: "Limpieza", usd: "25" }, { name: "Resina", usd: "40" }],
  payment: pago ? { method: "zelle", amount: pago, rate: "950", reference: "ABC123" } : undefined,
});

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  const id = await setupClinic("Consultorio Hoja", "J-00000000-0", { fullName: "Dra. Marta Hoja", username: "duena", password: "clave-larga-1" });
  sesion.token = await createSession(id);
  dueno = (await userBySession(sesion.token))!;
  paciente = await createPatient(dueno, { full_name: "Paciente Inventado" });
});
afterAll(closeDb);

describe("comprobante impreso del cobro", () => {
  it("sin logo y pagado: nombre del consultorio, datos, totales y «no es una factura»", async () => {
    let h = await hoja(await cobro("65"));
    expect(h).not.toContain("Atendido por"); // con un solo médico no se dice, como en pantalla
    const { id: otro } = await addDoctor(dueno, { name: "Luis Inventado", specialty: "Endodoncia", access: "asistencial" });
    h = await hoja(await cobro("65", otro));
    expect(h).toMatch(/<dt>Atendido por<\/dt><dd>[^<]*Luis Inventado \(Endodoncia\)<\/dd>/);
    expect(h).not.toContain("<img");
    for (const t of ["<strong>Consultorio Hoja</strong>", "Comprobante de cobro", "<dd>Paciente Inventado</dd>", "Limpieza", ">40,00<", "USD 65,00", "Bs. 61.750,00", "950,0000", ">Pagado<", "Zelle", "ABC123", "Control interno, no es una factura."]) expect(h).toContain(t);
    for (const t of ["Saldo pendiente", "<a ", "RIF", "J-00000000-0", "<button", "Factura"]) expect(h).not.toContain(t);
  });

  it("con saldo dice cuánto se pagó y cuánto falta", async () => {
    const h = await hoja(await cobro("20"));
    for (const t of [">Saldo pendiente<", "<dt>Pagado</dt><dd>USD 20,00</dd>", "<strong>USD 45,00</strong>"]) expect(h).toContain(t);
  });

  it("anulado, con motivo y con el número de factura anotado", async () => {
    const id = await cobro();
    await recordInvoice(dueno, id, { number: "000123", control: "" });
    await voidRecord(dueno, "charge", id, "Se cargó dos veces");
    const h = await hoja(id);
    for (const t of [">Anulado<", "Motivo de la anulación: Se cargó dos veces", "Factura 000123"]) expect(h).toContain(t);
    expect(h).not.toContain("Saldo pendiente");
  });

  it("con logo respeta si se muestra el nombre", async () => {
    const png = { type: "image/png", bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]) };
    const id = await cobro();
    await saveLogo(dueno, png);
    let h = await hoja(id);
    expect(h).toMatch(/<img src="\/api\/clinica\/logo\?v=\d+" alt="Logo de Consultorio Hoja"\/>/);
    expect(h).not.toContain("loading=");
    expect(h).toContain("<strong>Consultorio Hoja</strong>");
    await sql("update clinic_logos set show_name=false");
    h = await hoja(id);
    expect(h).toContain("<img");
    expect(h).not.toContain("<strong>Consultorio Hoja</strong>");
  });

  it("al imprimir, del pie solo queda «Powered by Citadent»", () => {
    const html = renderToStaticMarkup(createElement(SiteFooter));
    const alImprimir = html.replace(/<(p|span|nav) class="no-print"[^>]*>.*?<\/\1>/gs, "").replace(/<[^>]+>/g, "").trim();
    expect(alImprimir).toBe("Powered by Citadent.");
  });
});
