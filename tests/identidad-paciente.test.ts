import { describe, expect, it } from "vitest";
import { maskDocument, templateName } from "@/lib/mask";
import { callBackText, controlText, messageText } from "@/lib/messages";

const now = new Date("2031-03-10T13:00:00Z");
const data = { clinic: "Consultorio de Prueba", address: "", to: "  Cristian   Rios ", about: "", startsAt: new Date("2031-03-11T13:00:00Z") };
const KINDS = ["24h", "2h", "nueva_fecha", "reprogramar"] as const;

describe("documento enmascarado", () => {
  it.each([
    ["V-12345678", null, "V-****5678"], ["E-12345678", null, "E-****5678"], ["12345678", null, "****5678"],
    ["12.345.678", "V", "V-****5678"], ["1234", null, "**34"], ["12", null, "****"], ["", "V", ""], [null, null, ""],
  ])("%s (%s) → %s", (number, type, out) => expect(maskDocument(number, type)).toBe(out));
});

describe("identidad en los mensajes de la app", () => {
  it.each(KINDS)("%s: nombre, apellido y documento", (kind) => {
    expect(messageText(kind, { ...data, doc: "V-****5678" }, now)).toContain("*Cristian Rios* (Doc. V-****5678).");
  });
  it.each(KINDS)("%s: sin documento no deja restos", (kind) => {
    const text = messageText(kind, { ...data, doc: "" }, now);
    expect(text).toContain("*Cristian Rios*.");
    expect(text).not.toMatch(/Doc\.|\(\)/);
  });
  it("representante, control y llamada usan nombres completos", () => {
    const text = messageText("24h", { ...data, to: "María Rios", about: "Pedro Rios", doc: "V-****5678" }, now);
    expect(text).toContain("*María Rios*.");
    expect(text).toContain("la cita de Pedro Rios (Doc. V-****5678)");
    expect(controlText({ clinic: "C", to: "María Rios", about: "Pedro Rios" }, now)).toContain("la última visita de Pedro Rios");
    expect(callBackText("C", "Cristian Rios", now)).toContain("*Cristian Rios*.");
  });
  it("la variable de la plantilla recorta el nombre y nunca el documento", () => {
    expect(templateName("Cristian Rios", "", "V-****5678")).toBe("Cristian Rios (Doc. V-****5678)");
    expect(templateName("Cristian Rios", "", "")).toBe("Cristian Rios");
    for (const about of ["", "Pedro ".repeat(20)]) {
      const value = templateName("Nombre ".repeat(20), about, "V-****5678");
      expect(value.length).toBeLessThanOrEqual(60);
      expect(value).toContain("V-****5678)");
    }
  });
});
