import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import SlotFields from "@/components/SlotFields";

describe("selector de disponibilidad en el formulario de cita", () => {
  it("SlotFields renderiza el bloque «Disponibilidad del día» junto a Fecha, Hora y Duración", () => {
    const html = renderToStaticMarkup(createElement(SlotFields, { date: "2027-03-10", ignoreId: "cita-1" }));
    expect(html).toContain("Disponibilidad del día");
    expect(html).toContain('name="date"');
    expect(html).toContain('name="time"');
    expect(html).toContain('name="minutes"');
  });

  it("globals.css define las clases de los chips y el modo de movimiento reducido", () => {
    const css = readFileSync(fileURLToPath(new URL("../src/app/globals.css", import.meta.url)), "utf8");
    expect(css).toContain(".slot-chip");
    expect(css).toContain(".slot-chip.libre");
    expect(css).toContain(".slot-chip.elegida");
    expect(css).toContain("prefers-reduced-motion");
  });
});
