/** El logo en teléfono (arriba, en lugar de las iniciales) y su sección en Ajustes. */
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const sesion = vi.hoisted(() => ({ token: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "odonto_sesion" ? { value: sesion.token } : undefined), set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRIGE ${u}`); }, notFound: () => {}, usePathname: () => "/ajustes", useRouter: () => ({}) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import AppLayout from "@/app/(app)/layout";
import SettingsPage from "@/app/(app)/ajustes/page";
import AgendaPage from "@/app/(app)/page";
import { uploadLogoAction } from "@/app/actions";
import { addAssistant, createSession, setupClinic, userBySession } from "@/lib/accounts";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { hasLogo, saveLogo } from "@/lib/logo";

let dueno: User, asistente = "";
async function texto(el: ReactNode) {
  const stream = await renderToReadableStream(el);
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!-- -->/g, "");
}
const marco = async () => texto(await AppLayout({ children: createElement("p") }));
const cabecera = (html: string) => /<header class="topbar">.*?<\/header>/s.exec(html)![0];
const ajustes = async () => texto(await SettingsPage());
const png = () => saveLogo(dueno, { type: "image/png", bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]) });

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  const id = await setupClinic("Consultorio Logo", "", { fullName: "Dra. Marta Logo", username: "duena", password: "clave-larga-1" });
  sesion.token = await createSession(id);
  dueno = (await userBySession(sesion.token))!;
  await addAssistant(dueno, { fullName: "Asis Logo", username: "asis", password: "clave-larga-2" });
  await sql("update users set must_change=false where username='asis'");
  asistente = await createSession((await sql<{ id: string }>("select id from users where username='asis'"))[0].id);
});
afterAll(closeDb);

it("la Agenda ya no avisa del código de recuperación; en Ajustes se sigue pudiendo generar", async () => {
  expect(await texto(await AgendaPage({ searchParams: Promise.resolve({}) }))).not.toContain("código de recuperación");
  expect(await ajustes()).toContain("Código de recuperación");
});

it("la tarjeta «Usuarios» es un solo enlace con su pastilla «Abrir»", async () => {
  const tarjeta = /<a class="card acceso-usuarios" href="\/usuarios">.*?<\/a>/s.exec(await ajustes())![0];
  expect(tarjeta).toContain('<span class="button primary">Abrir ›</span>');
  expect(tarjeta).toContain("Médicos y asistentes</span>");
  expect(tarjeta.match(/<a |<button/g)).toHaveLength(1);
});

describe("logo del consultorio en teléfono y en Ajustes", () => {
  it("sin logo: iniciales arriba, y el formulario de subida a la vista antes de «Mi cuenta»", async () => {
    const arriba = cabecera(await marco());
    expect(arriba).toContain('class="avatar');
    expect(arriba).not.toContain("logo-movil");
    const html = await ajustes();
    const i = html.indexOf('id="logo"');
    expect(i).toBeGreaterThan(html.indexOf("acceso-usuarios"));
    expect(i).toBeLessThan(html.indexOf('id="cuenta"'));
    expect(html).toContain("Se muestra en el menú de la computadora y arriba en el teléfono.");
    expect(html).toContain('type="file"');
    expect(html.match(/type="checkbox" name="show_name"/g)).toHaveLength(1);
    expect(html).not.toContain("Cambiar o quitar el logo");
  });

  it("con logo: arriba va el logo con su texto, y en Ajustes la vista previa con los formularios plegados", async () => {
    await png();
    const arriba = cabecera(await marco());
    expect(arriba).toMatch(/<img class="logo-movil"[^>]*alt="Logo de Consultorio Logo"/);
    expect(arriba).toContain('<span class="clinica">Consultorio Logo</span>');
    const html = await ajustes();
    expect(html).toContain('class="logo-preview"');
    const plegado = /<details><summary>Cambiar o quitar el logo<\/summary>.*?<\/details>/s.exec(html)![0];
    for (const t of ['type="file"', "Subir logo", "Quitar logo"]) expect(plegado).toContain(t);
    expect(html.split('type="file"')).toHaveLength(2);
  });

  it("con logo: la firma va una sola vez, al pie bajo el rol, y el nombre lleva su letra", async () => {
    const html = await marco();
    expect(html.split("Powered by Citadent")).toHaveLength(3); // menú y pie de página
    expect(cabecera(html)).toContain('</span><span class="powered-by">Powered by Citadent</span>');
    expect(html).toContain('<strong class="brand-clinic principal fuente-nombre">Consultorio Logo</strong>');
  });

  it("si el logo ya trae el nombre, en el teléfono se oculta solo a la vista", async () => {
    await sql("update clinic_logos set show_name=false");
    expect(cabecera(await marco())).toContain('<span class="clinica visually-hidden">Consultorio Logo</span>');
  });

  it("con logo la casilla del nombre sale una sola vez, y cambiar la imagen no cambia lo guardado", async () => {
    for (const mostrar of [false, true]) {
      await sql("update clinic_logos set show_name=$1", [mostrar]);
      const html = await ajustes();
      expect(html.match(/type="checkbox" name="show_name"/g)).toHaveLength(1);
      // Se envía lo que de verdad trae el formulario de subida.
      const subida = html.split("</form>").find((f) => f.includes('type="file"'))!.split("<form").pop()!;
      expect(subida).not.toContain('type="checkbox"');
      const form = new FormData();
      if (subida.includes('<input type="hidden" name="show_name" value="on"/>')) form.set("show_name", "on");
      form.set("logo", new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])], "otro.png", { type: "image/png" }));
      expect((await uploadLogoAction({}, form))?.error).toBeUndefined();
      expect((await hasLogo(dueno.clinicId)).showName).toBe(mostrar);
    }
  });

  it("la asistente ve el logo arriba pero no puede cambiarlo", async () => {
    sesion.token = asistente;
    expect(cabecera(await marco())).toContain("logo-movil");
    const html = await ajustes();
    expect(html).not.toContain('id="logo"');
    expect(html).not.toContain('type="file"');
  });
});
