import { describe, expect, it } from "vitest";
import { normalizePhone } from "@/lib/patients";

describe("normalizePhone (alta de paciente)", () => {
  it.each([
    ["+57 300 1234567", "+573001234567"],
    ["57 3001234567", "+573001234567"],
    ["573001234567", "+573001234567"],
    ["3001234567", "+573001234567"],
    ["0414-1234567", "+584141234567"],
    ["+58 414 1234567", "+584141234567"],
  ])("acepta %s", (raw, expected) => {
    expect(normalizePhone(raw)).toBe(expected);
  });

  it.each(["", "2001234567", "+57 1 2345678x"])("rechaza %j", (raw) => {
    expect(normalizePhone(raw)).toBeNull();
  });
});
