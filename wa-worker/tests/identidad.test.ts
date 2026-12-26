import { describe, expect, it } from "vitest";
import { fullName, maskDocument } from "../src/mask.js";
import { renderMessage, type ReminderKind } from "../src/messages.js";

const now = new Date("2031-03-10T13:00:00Z");
const base = { name: "  Cristian   Rios ", clinic: "Consultorio de Prueba", startsAt: new Date("2031-03-10T18:00:00Z"), now };
const KINDS: ReminderKind[] = ["r24", "r2", "cancel", "ack_confirm", "ack_cancel", "ask_cancel"];

describe("documento enmascarado", () => {
  it.each([
    ["V-12345678", null, "V-****5678"], ["E-12345678", null, "E-****5678"], ["12345678", null, "****5678"],
    ["12.345.678", "V", "V-****5678"], ["v 12.345.678", null, "V-****5678"], ["1234", null, "**34"], ["123", "V", "V-*23"],
    ["12", "V", "V-****"], ["", "V", ""], ["   ", null, ""], [null, "V", ""], [undefined, null, ""],
  ])("%s (%s) → %s", (number, type, out) => expect(maskDocument(number, type)).toBe(out));

  it("limpia espacios del nombre", () => {
    expect(fullName("  Ana   María  Pérez ")).toBe("Ana María Pérez");
    expect(fullName(null)).toBe("");
  });
});

describe("identidad en los mensajes", () => {
  it.each(KINDS)("%s lleva nombre y apellido; documento solo en comprobantes de confirmación", (kind) => {
    const text = renderMessage(kind, { ...base, doc: "V-****5678" });
    expect(text).toContain("*Cristian Rios*");
    expect(text).not.toContain("Paciente:");
    if (kind === "ack_confirm") {
      expect(text).toContain("\n🪪 Doc. V-****5678\n");
    } else {
      expect(text).not.toContain("Doc.");
    }
  });
  it.each(KINDS)("%s sin documento no deja restos", (kind) => {
    const text = renderMessage(kind, { ...base, doc: "" });
    expect(text).toContain("*Cristian Rios*");
    expect(text).not.toMatch(/Doc\.|🪪|\(\)|\n{3}/);
  });
  it("al representante se le nombra el paciente", () => {
    const text = renderMessage("r24", { ...base, name: "María Rios", about: "Pedro Rios", doc: "V-****5678" });
    expect(text).toContain("*María Rios*.");
    expect(text).toContain("la cita de *Pedro Rios*");
    expect(text).not.toContain("V-****5678");
  });
  it("sin nombre saluda sin nombre ni documento", () => {
    const text = renderMessage("r24", { ...base, name: " ", doc: "V-****5678" });
    expect(text).toMatch(/^Buenos días\. Esperamos/);
  });
  it("la cortesía usa nombre y apellido sin documento", () => {
    const text = renderMessage("ack_thanks", { ...base, doc: "V-****5678" });
    expect(text).toContain("¡Con mucho gusto, Cristian Rios!");
    expect(text).not.toContain("5678");
  });
});
