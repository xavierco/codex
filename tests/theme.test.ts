import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const css = read("../src/app/globals.css");
const rootLayout = read("../src/app/layout.tsx");
const appLayout = read("../src/app/(app)/layout.tsx");

describe("diseño único (crema)", () => {
  it("las reglas crema van acotadas a data-theme y a >=1024px", () => {
    expect(css).toContain('html[data-theme="crema"]');
    const media = css.indexOf("@media (min-width: 1024px)");
    expect(media).toBeGreaterThan(-1);
    expect(css.indexOf('html[data-theme="crema"]')).toBeGreaterThan(media);
  });

  it("la animación de la muelita respeta prefers-reduced-motion", () => {
    expect(css).toContain("prefers-reduced-motion: reduce");
    expect(css).toContain("@keyframes muelita-flota");
  });

  it("el script inicial fija data-theme crema y limpia la clave antigua", () => {
    expect(rootLayout).toContain("data-theme','crema'");
    expect(rootLayout).toContain("removeItem('citadent-tema')");
  });

  it("el layout autenticado ya no contiene ThemeSwitch", () => {
    expect(appLayout).not.toContain("ThemeSwitch");
  });
});
