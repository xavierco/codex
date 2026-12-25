import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import SiteFooter from "@/components/SiteFooter";
import CondicionesPage from "@/app/(publico)/condiciones/page";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const css = read("../src/app/globals.css");
const layout = read("../src/app/(app)/layout.tsx");
const ajustes = read("../src/app/(app)/ajustes/page.tsx");

describe("pie de página", () => {
  const html = renderToStaticMarkup(createElement(SiteFooter));

  it("muestra «Todos los derechos reservados» y el año actual", () => {
    expect(html).toContain("Todos los derechos reservados");
    expect(html).toContain(`© ${new Date().getFullYear()} Citadent`);
  });

  it("tiene los 3 enlaces legales", () => {
    expect(html).toContain('href="/privacidad"');
    expect(html).toContain('href="/condiciones"');
    expect(html).toContain('href="/eliminar-datos"');
  });
});

describe("logo del consultorio", () => {
  it("el CSS define .brand-logo y .powered-by", () => {
    expect(css).toContain(".brand-logo");
    expect(css).toContain(".powered-by");
  });

  it("condiciones tiene la sección de logotipos", () => {
    const html = renderToStaticMarkup(createElement(CondicionesPage));
    expect(html).toContain("Logotipos y contenido que subes");
  });

  it("el layout autenticado importa SiteFooter y hasLogo", () => {
    expect(layout).toContain("SiteFooter");
    expect(layout).toContain("hasLogo");
  });

  it("la página de ajustes tiene la sección del logo", () => {
    expect(ajustes).toContain("Logo de tu consultorio");
  });
});
