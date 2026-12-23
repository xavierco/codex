import { describe, expect, it } from "vitest";
import { parseInbound } from "@/lib/whatsapp/parse";

const wrap = (value: unknown) => ({ entry: [{ changes: [{ value }] }] });

describe("parseInbound", () => {
  it("lee intención desde el payload del botón", () => {
    const events = parseInbound(
      wrap({
        messages: [
          {
            id: "wamid.A1",
            from: "584141234567",
            context: { id: "wamid.OUT1" },
            type: "button",
            button: { payload: "o:3f2a9c1e-aaaa-4bbb-8ccc-0123456789ab:camino", text: "Voy en camino" },
          },
        ],
      }),
    );
    expect(events).toEqual([
      {
        type: "message",
        eventKey: "wamid.A1",
        from: "584141234567",
        contextWamid: "wamid.OUT1",
        intent: "camino",
        buttonPayload: "o:3f2a9c1e-aaaa-4bbb-8ccc-0123456789ab:camino",
      },
    ]);
  });

  it("normaliza texto libre con tildes y mayúsculas, sin conservar el texto", () => {
    const events = parseInbound(
      wrap({
        messages: [
          { id: "w1", from: "1", text: { body: "  ¡Sí!  " } },
          { id: "w2", from: "1", text: { body: "Estoy en camino" } },
          { id: "w3", from: "1", text: { body: "BÁJA" } },
          { id: "w4", from: "1", text: { body: "Alta" } },
          { id: "w5", from: "1", text: { body: "quiero cambiar la cita para el jueves" } },
        ],
      }),
    );
    expect(events.map((e) => (e.type === "message" ? e.intent : null))).toEqual(["confirm", "camino", "stop", "alta", "unknown"]);
    expect(JSON.stringify(events)).not.toContain("jueves");
  });

  it("lee estados fallidos con código y título", () => {
    const events = parseInbound(
      wrap({
        statuses: [
          {
            id: "wamid.OUT9",
            status: "failed",
            timestamp: "1",
            recipient_id: "584141234567",
            errors: [{ code: 131026, title: "Message undeliverable" }],
          },
        ],
      }),
    );
    expect(events).toEqual([
      {
        type: "status",
        eventKey: "wamid.OUT9:failed",
        wamid: "wamid.OUT9",
        status: "failed",
        errorCode: "131026",
        errorTitle: "Message undeliverable",
      },
    ]);
  });

  it("mensaje sin from con from_user_id no falla y deja from vacío", () => {
    const events = parseInbound(wrap({ messages: [{ id: "wu1", from_user_id: "US.x", button: { payload: "o:wa-m-0000001:confirm" } }] }));
    expect(events).toEqual([
      { type: "message", eventKey: "wu1", from: "", intent: "confirm", buttonPayload: "o:wa-m-0000001:confirm" },
    ]);
  });

  it("status played se trata como read", () => {
    const events = parseInbound(wrap({ statuses: [{ id: "wamid.P1", status: "played" }] }));
    expect(events).toEqual([{ type: "status", eventKey: "wamid.P1:read", wamid: "wamid.P1", status: "read" }]);
  });

  it.each([
    ["null", null],
    ["cadena", "hola"],
    ["arreglo vacío", []],
    ["entry no arreglo", { entry: 5 }],
    ["changes con basura", { entry: [{ changes: [null, 3, { value: "x" }] }] }],
    ["estado desconocido", wrap({ statuses: [{ id: "w", status: "warped" }] })],
    ["mensaje sin id", wrap({ messages: [{ from: "1", text: { body: "si" } }] })],
  ])("ignora basura: %s", (_name, payload) => {
    const events = parseInbound(payload);
    expect(events).toEqual([]);
  });

  it("botón con payload basura no fija intención ni conserva el payload", () => {
    const events = parseInbound(wrap({ messages: [{ id: "w9", from: "1", button: { payload: "o:%%:drop;--" } }] }));
    expect(events).toEqual([{ type: "message", eventKey: "w9", from: "1", intent: "unknown" }]);
  });

  it("mensaje vacío produce intención unknown sin texto", () => {
    const events = parseInbound(wrap({ messages: [{ id: "w7", from: "1", text: { body: "   " } }] }));
    expect(events).toEqual([{ type: "message", eventKey: "w7", from: "1", intent: "unknown" }]);
  });
});
