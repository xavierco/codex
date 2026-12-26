import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isAuthorized, tokenEquals } from "../src/auth.js";
import { assertClinicId, isValidClinicId, sessionDir } from "../src/clinic-id.js";
import { PAUSE_MAX_MS, PAUSE_MIN_MS, humanPauseMs, remainingQuota, veDayStart, veHour, withinWindow } from "../src/limits.js";
import { renderMessage } from "../src/messages.js";
import { isOptOut, normalizeText, parseReply } from "../src/parser.js";

describe("clinic_id y rutas de sesión", () => {
  const root = mkdtempSync(path.join(tmpdir(), "wa-"));
  it("acepta ids normales y arma sessions/<clinic_id>", () => {
    expect(isValidClinicId("3f2a9c1e-7b44-4d0a-9c11-0a1b2c3d4e5f")).toBe(true);
    expect(sessionDir(root, "clinica_1")).toBe(path.join(root, "clinica_1"));
  });
  it.each(["../x", "a/b", "..", ".", "", "a b", "a\\b", "/etc", "x\0y", "%2e%2e", "-rf", "a".repeat(65)])("rechaza %j (path traversal)", (bad) => {
    expect(isValidClinicId(bad)).toBe(false);
    expect(() => assertClinicId(bad)).toThrow();
    expect(() => sessionDir(root, bad)).toThrow();
  });
  it("rechaza no-strings", () => { expect(isValidClinicId(undefined)).toBe(false); expect(isValidClinicId(5)).toBe(false); });
});

describe("autenticación por token", () => {
  const T = "token-de-prueba-123456";
  it("sin token configurado rechaza TODO, incluso cabecera vacía o 'Bearer '", () => {
    for (const cfg of [undefined, "", "corto"]) {
      expect(isAuthorized(`Bearer ${cfg ?? ""}`, cfg)).toBe(false);
      expect(isAuthorized(undefined, cfg)).toBe(false);
      expect(isAuthorized("Bearer ", cfg)).toBe(false);
    }
  });
  it("acepta solo el token exacto", () => {
    expect(isAuthorized(`Bearer ${T}`, T)).toBe(true);
    expect(isAuthorized(`Bearer ${T}x`, T)).toBe(false);
    expect(isAuthorized(T, T)).toBe(false);
    expect(isAuthorized(undefined, T)).toBe(false);
  });
  it("compara en tiempo constante (resúmenes de igual largo)", () => {
    expect(tokenEquals("a", "a")).toBe(true);
    expect(tokenEquals("a", "aaaaaaaaaaaaaaaa")).toBe(false);
  });
});

describe("parser determinista 0% IA", () => {
  it.each([
    ["SI", "confirm"], ["  Sí  ", "confirm"], ["CONFIRMAR", "confirm"], ["Confirmar!", "confirm"],
    ["no", "cancel"], ["NO", "cancel"], ["Cancelar", "cancel"], ["cancelár", "cancel"],
    ["REPROGRAMAR", "reschedule"], ["reprogramar.", "reschedule"],
    ["BAJA", "optout"], ["baja", "optout"], [" Baja ", "optout"], ["STOP", "optout"],
    ["1", "menu_1"], ["2", "menu_2"], ["3", "menu_3"], ["0", "menu_0"], ["1️⃣", "menu_1"], [" 2 ", "menu_2"],
    ["quiero una cita para mañana", "unknown"], ["", "unknown"], ["¿¿??", "unknown"],
  ])("%j → %s", (text, intent) => { expect(parseReply(text).intent).toBe(intent); });
  it("normaliza mayúsculas, acentos y espacios", () => { expect(normalizeText("  CONFÍRMÓ   ya!! ")).toBe("confirmo ya"); });
  it("BAJA se detecta aunque venga dentro de una frase", () => {
    expect(isOptOut("por favor BAJA")).toBe(true);
    expect(isOptOut("No me escriban más")).toBe(true);
    expect(isOptOut("bajar peso")).toBe(false);
    expect(isOptOut("si")).toBe(false);
  });
  it("es determinista: misma entrada, misma salida", () => { expect(parseReply("Sí")).toEqual(parseReply("Sí")); });
});

describe("límites anti-bloqueo (Venezuela UTC-4)", () => {
  it("convierte a hora de Caracas sin horario de verano", () => {
    expect(veHour(new Date("2026-07-01T12:00:00Z"))).toBe(8);
    expect(veHour(new Date("2026-01-01T12:00:00Z"))).toBe(8);
    expect(veHour(new Date("2026-01-01T03:59:00Z"))).toBe(23);
  });
  it("ventana 08:00–20:00: bordes", () => {
    expect(withinWindow(new Date("2026-03-10T11:59:59Z"), 8, 20)).toBe(false); // 07:59 VE
    expect(withinWindow(new Date("2026-03-10T12:00:00Z"), 8, 20)).toBe(true);  // 08:00 VE
  });
  it("19:59 VE dentro, 20:00 VE fuera", () => {
    expect(withinWindow(new Date("2026-03-10T23:59:59Z"), 8, 20)).toBe(true);
    expect(withinWindow(new Date("2026-03-11T00:00:00Z"), 8, 20)).toBe(false);
  });
  it("el día de Caracas empieza a las 04:00 UTC", () => {
    expect(veDayStart(new Date("2026-03-10T10:00:00Z")).toISOString()).toBe("2026-03-10T04:00:00.000Z");
    expect(veDayStart(new Date("2026-03-11T02:00:00Z")).toISOString()).toBe("2026-03-10T04:00:00.000Z");
  });
  it("pausa humana siempre entre 8 y 20 s", () => {
    expect(humanPauseMs(() => 0)).toBe(PAUSE_MIN_MS);
    expect(humanPauseMs(() => 0.999999)).toBeLessThanOrEqual(PAUSE_MAX_MS);
    for (let i = 0; i < 200; i++) { const p = humanPauseMs(); expect(p).toBeGreaterThanOrEqual(8_000); expect(p).toBeLessThanOrEqual(20_000); }
  });
  it("cupo restante = mínimo entre hora y día", () => {
    expect(remainingQuota({ maxPerHour: 25, maxPerDay: 120 }, 0, 0)).toBe(25);
    expect(remainingQuota({ maxPerHour: 25, maxPerDay: 120 }, 25, 25)).toBe(0);
    expect(remainingQuota({ maxPerHour: 25, maxPerDay: 30 }, 5, 28)).toBe(2);
    expect(remainingQuota({ maxPerHour: 5, maxPerDay: 30 }, 9, 9)).toBe(0);
  });
});

describe("mensajes sin datos clínicos", () => {
  const text = renderMessage("r24", { name: "Ana", clinic: "Clínica Sonrisa", startsAt: new Date("2026-03-10T14:00:00Z") });
  it("incluye el nombre, consultorio, fecha/hora y BAJA", () => {
    expect(text).toContain("Ana"); expect(text).toContain("Clínica Sonrisa"); expect(text).toContain("BAJA");
    expect(text).toMatch(/10:00/);
  });
  it("las variables que recibe no tienen campo clínico", () => {
    expect(text).not.toMatch(/diagn|tratamiento|motivo|precio|\$/i);
  });
});
