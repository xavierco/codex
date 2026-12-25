import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import SupportChat from "@/components/SupportChat";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const css = read("../src/app/globals.css");
const layout = read("../src/app/(app)/layout.tsx");
const componente = read("../src/components/SupportChat.tsx");

describe("ayuda / soporte (interfaz)", () => {
  it("muestra el botón Soporte 24/7 y no pinta el panel hasta abrirlo", () => {
    const html = renderToStaticMarkup(createElement(SupportChat));
    expect(html).toContain("support-fab");
    expect(html).toMatch(/<button[^>]*class="support-fab"[^>]*>[\s\S]*Soporte 24\/7<\/button>/);
    expect(html).not.toContain('role="dialog"');
  });

  it("el CSS define el botón, el panel, las burbujas y el modo de movimiento reducido", () => {
    expect(css).toContain(".support-fab");
    expect(css).toContain(".support-panel");
    expect(css).toContain(".support-msg.usuario");
    expect(css).toContain(".support-msg.ayuda");
    expect(css).toContain("bottom: calc(96px + env(safe-area-inset-bottom))");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*\.support-fab/);
  });

  it("el layout autenticado monta SupportChat una sola vez", () => {
    expect(layout).toContain('import SupportChat from "@/components/SupportChat"');
    expect(layout.match(/<SupportChat\b[^>]*\/>/g)).toHaveLength(1);
    // Historial por usuario: quien entre después en la misma pestaña no ve el de otro.
    expect(layout).toContain("<SupportChat key={user.id} usuario={user.id} nombre={shortName(user.fullName).slice(0, 40)} v={version()} />");
    expect(componente).toContain("${CLAVE_AYUDA}:${usuario}");
  });

  it("el componente no usa HTML crudo", () => {
    expect(componente).not.toContain("dangerouslySetInnerHTML");
    expect(componente).toContain('"Content-Type": "application/json"');
    expect(componente).toContain('credentials: "same-origin"');
  });
});
