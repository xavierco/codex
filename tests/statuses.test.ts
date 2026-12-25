import { describe, expect, it } from "vitest";
import { BUSY, TRANSITIONS } from "@/lib/statuses";

describe("estado En camino", () => {
  it("ocupa el horario como Confirmada", () => {
    expect(BUSY).toContain("En camino");
  });

  it("se llega desde Pendiente o Confirmada y sale a los estados de llegada", () => {
    expect(TRANSITIONS.Pendiente).toContain("En camino");
    expect(TRANSITIONS.Confirmada).toContain("En camino");
    for (const next of ["En sala", "Atendida", "No asistió", "Cancelada"] as const) {
      expect(TRANSITIONS["En camino"]).toContain(next);
    }
  });

  it("no permite saltar a estados no previstos", () => {
    expect(TRANSITIONS["En camino"]).not.toContain("Reprogramada");
    expect(TRANSITIONS.Atendida).toEqual([]);
    expect(TRANSITIONS.Cancelada).toEqual([]);
  });
});
