import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import LogoField from "@/components/LogoField";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const css = read("../src/app/globals.css");
const ajustes = read("../src/app/(app)/ajustes/page.tsx");

describe("LogoField", () => {
  const html = renderToStaticMarkup(createElement(LogoField));

  it("muestra la guía de tamaño", () => {
    expect(html).toContain("600 × 220");
  });

  it("mantiene el input de archivo con name=logo y tipos permitidos", () => {
    expect(html).toContain('name="logo"');
    expect(html).toContain('accept="image/png,image/jpeg,image/webp"');
  });

  it("la hoja de estilos define la caja de vista previa", () => {
    expect(css).toContain(".logo-preview-box");
  });

  it("ajustes usa LogoField", () => {
    expect(ajustes).toContain('import LogoField from "@/components/LogoField"');
    expect(ajustes).toContain("<LogoField />");
  });
});
