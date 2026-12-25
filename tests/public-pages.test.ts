import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PrivacidadPage, { metadata as privacidadMeta } from "@/app/(publico)/privacidad/page";
import CondicionesPage, { metadata as condicionesMeta } from "@/app/(publico)/condiciones/page";
import EliminarDatosPage, { metadata as eliminarMeta } from "@/app/(publico)/eliminar-datos/page";

const pages = [
  { name: "privacidad", render: () => renderToStaticMarkup(createElement(PrivacidadPage)), meta: privacidadMeta },
  { name: "condiciones", render: () => renderToStaticMarkup(createElement(CondicionesPage)), meta: condicionesMeta },
  { name: "eliminar-datos", render: () => renderToStaticMarkup(createElement(EliminarDatosPage)), meta: eliminarMeta },
];

const CONTACT = "contacto.citadent@gmail.com";
const sourcePath = (name: string) => fileURLToPath(new URL(`../src/app/(publico)/${name}/page.tsx`, import.meta.url));

describe("páginas públicas", () => {
  for (const page of pages) {
    describe(page.name, () => {
      it("renderiza en el servidor sin error", () => {
        const html = page.render();
        expect(html).toContain("<h1>");
        expect(html.length).toBeGreaterThan(200);
      });

      it("contiene el correo de contacto", () => {
        expect(page.render()).toContain(CONTACT);
      });

      it("tiene title y description en metadata", () => {
        expect(typeof page.meta.title).toBe("string");
        expect(typeof page.meta.description).toBe("string");
      });

      it("no importa sesión, base de datos ni grupo (app) y no es dinámica", () => {
        const src = readFileSync(sourcePath(page.name), "utf8");
        expect(src).not.toMatch(/@\/lib\/(session|db|accounts)/);
        expect(src).not.toMatch(/requireUser|currentUser|cookies\(|headers\(/);
        expect(src).not.toMatch(/export const dynamic/);
      });
    });
  }

  it("enlaza entre las tres páginas en el pie", () => {
    for (const page of pages) {
      const html = page.render();
      expect(html).toContain('href="/privacidad"');
      expect(html).toContain('href="/condiciones"');
      expect(html).toContain('href="/eliminar-datos"');
    }
  });
});
