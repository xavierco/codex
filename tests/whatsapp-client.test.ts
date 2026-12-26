import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendTemplate } from "@/lib/whatsapp/client";
import { TEMPLATE_TEXTS, buildTemplatePayload, sanitizeVar } from "@/lib/whatsapp/templates";

const OUT = "abcd1234-ef56";
const TO = "584141234567";
const TOKEN = "EAAG_TEST_TOKEN_SECRETO_987";

function fakeResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function liveEnv() {
  vi.stubEnv("WHATSAPP_MODE", "live");
  vi.stubEnv("WHATSAPP_TOKEN", TOKEN);
  vi.stubEnv("WHATSAPP_PHONE_ID", "1234567890");
  vi.stubEnv("WHATSAPP_GRAPH_VERSION", "");
}

process.env.WHATSAPP_TEMPLATE_BUTTONS = "true";

const payloadR24 = () =>
  buildTemplatePayload("r24", TO, { first: "Ana", clinic: "Consultorio Sur", date: "viernes 25 de diciembre", time: "9:00 a. m." }, OUT);

describe("templates", () => {
  it("r24: nombre, idioma, body y tres botones con payloads", () => {
    const p = payloadR24();
    expect(p.messaging_product).toBe("whatsapp");
    expect(p.to).toBe(TO);
    expect(p.type).toBe("template");
    expect(p.template.name).toBe("cita_recordatorio_24h");
    expect(p.template.language).toEqual({ code: "es" });
    expect(p.template.components).toEqual([
      {
        type: "body",
        parameters: [
          { type: "text", text: "Ana" },
          { type: "text", text: "Consultorio Sur" },
          { type: "text", text: "viernes 25 de diciembre" },
          { type: "text", text: "9:00 a. m." },
        ],
      },
      { type: "button", sub_type: "quick_reply", index: "0", parameters: [{ type: "payload", payload: `o:${OUT}:confirm` }] },
      { type: "button", sub_type: "quick_reply", index: "1", parameters: [{ type: "payload", payload: `o:${OUT}:cancel` }] },
      { type: "button", sub_type: "quick_reply", index: "2", parameters: [{ type: "payload", payload: `o:${OUT}:stop` }] },
    ]);
  });

  it("r2: tres variables de body y dos botones (camino, no)", () => {
    const p = buildTemplatePayload("r2", TO, { first: "Luis", clinic: "Consultorio Sur", time: "2:30 p. m." }, OUT);
    expect(p.template.name).toBe("cita_recordatorio_2h");
    expect(p.template.components).toEqual([
      {
        type: "body",
        parameters: [
          { type: "text", text: "Luis" },
          { type: "text", text: "Consultorio Sur" },
          { type: "text", text: "2:30 p. m." },
        ],
      },
      { type: "button", sub_type: "quick_reply", index: "0", parameters: [{ type: "payload", payload: `o:${OUT}:camino` }] },
      { type: "button", sub_type: "quick_reply", index: "1", parameters: [{ type: "payload", payload: `o:${OUT}:cancel` }] },
    ]);
  });

  it("cancel: cuatro variables y sin botones", () => {
    const p = buildTemplatePayload("cancel", TO, { first: "Eva", clinic: "C", date: "lunes 5", time: "8:00 a. m." }, OUT);
    expect(p.template.name).toBe("cita_cancelada");
    expect(p.template.components).toHaveLength(1);
    expect(p.template.components[0]).toMatchObject({ type: "body" });
  });

  it("r24 y cancel exigen date", () => {
    expect(() => buildTemplatePayload("r24", TO, { first: "A", clinic: "C", time: "9" }, OUT)).toThrow();
    expect(() => buildTemplatePayload("cancel", TO, { first: "A", clinic: "C", time: "9" }, OUT)).toThrow();
  });

  it("rechaza outboundId que el parser no reconocería", () => {
    expect(() => buildTemplatePayload("r2", TO, { first: "A", clinic: "C", time: "9" }, "corto")).toThrow();
  });

  it("TEMPLATE_TEXTS contiene los textos exactos", () => {
    expect(TEMPLATE_TEXTS.r24.text).toBe(
      "Reciba un cordial saludo, {{1}}.\n\nLe recordamos su cita en {{2}} el *{{3}}* a las *{{4}}*\n\n¿Nos confirma su asistencia? ¡Le esperamos!",
    );
    expect(TEMPLATE_TEXTS.r24.buttons).toEqual(["Sí, asistiré", "No podré ir", "Dejar de recibir"]);
    expect(TEMPLATE_TEXTS.r2.text).toBe(
      "Reciba un cordial saludo, {{1}}.\n\nSu cita en {{2}} es hoy a las *{{3}}*\n\nSi ya viene en camino, le agradecemos avisarnos con el botón.",
    );
    expect(TEMPLATE_TEXTS.r2.buttons).toEqual(["Estoy en camino", "No podré ir"]);
    expect(TEMPLATE_TEXTS.cancel.text).toBe(
      "Reciba un cordial saludo, {{1}}.\n\nLe informamos que su cita en {{2}} del *{{3}}* a las *{{4}}* fue cancelada\n\nPara acordar una nueva fecha, escríbanos o comuníquese con el consultorio.",
    );
    expect(TEMPLATE_TEXTS.cancel.buttons).toEqual([]);
  });
});

describe("saneo de variables", () => {
  it("quita saltos de línea y colapsa espacios", () => {
    expect(sanitizeVar("Ana\n\nMaría    Pérez\t x")).toBe("Ana María Pérez x");
  });

  it("recorta a 60 caracteres", () => {
    expect(sanitizeVar("x".repeat(100))).toHaveLength(60);
  });

  it("nombre vacío → paciente", () => {
    const p = buildTemplatePayload("r2", TO, { first: "   \n ", clinic: "C", time: "9" }, OUT);
    expect(p.template.components[0]).toMatchObject({ parameters: [{ text: "paciente" }, { text: "C" }, { text: "9" }] });
  });

  it("ninguna variable tiene saltos ni más de 4 espacios seguidos", () => {
    const p = buildTemplatePayload("cancel", TO, { first: "A\nB", clinic: "C      D", date: "l\r\n5", time: "9" }, OUT);
    const texts = (p.template.components[0] as { parameters: { text: string }[] }).parameters.map((x) => x.text);
    for (const t of texts) {
      expect(t).not.toMatch(/[\r\n]/);
      expect(t).not.toMatch(/ {5,}/);
    }
  });
});

describe("sendTemplate", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("dryrun por defecto: ok con wamid dryrun-* y sin llamar a fetch", async () => {
    vi.stubEnv("WHATSAPP_MODE", "");
    vi.stubEnv("WHATSAPP_TOKEN", "");
    const r = await sendTemplate(payloadR24());
    expect(r).toEqual({ ok: true, wamid: expect.stringMatching(/^dryrun-[0-9a-f]+$/) });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("dryrun explícito tampoco llama a fetch", async () => {
    vi.stubEnv("WHATSAPP_MODE", "dryrun");
    await sendTemplate(payloadR24());
    expect(fetch).not.toHaveBeenCalled();
  });

  it("live sin token o sin phone id → disabled", async () => {
    vi.stubEnv("WHATSAPP_MODE", "live");
    vi.stubEnv("WHATSAPP_TOKEN", "");
    vi.stubEnv("WHATSAPP_PHONE_ID", "123");
    expect(await sendTemplate(payloadR24())).toEqual({ ok: false, kind: "disabled" });
    vi.stubEnv("WHATSAPP_TOKEN", TOKEN);
    vi.stubEnv("WHATSAPP_PHONE_ID", "");
    expect(await sendTemplate(payloadR24())).toEqual({ ok: false, kind: "disabled" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("live OK: POST a Graph con Bearer, versión por defecto y devuelve wamid", async () => {
    liveEnv();
    vi.mocked(fetch).mockResolvedValue(fakeResponse(200, { messages: [{ id: "wamid.ABC" }] }));
    const r = await sendTemplate(payloadR24());
    expect(r).toEqual({ ok: true, wamid: "wamid.ABC" });
    const [url, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://graph.facebook.com/v21.0/1234567890/messages");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(init.body as string)).toEqual(payloadR24());
  });

  it("live 429 → transient", async () => {
    liveEnv();
    vi.mocked(fetch).mockResolvedValue(fakeResponse(429, { error: { code: 4, message: "Too many" } }));
    expect(await sendTemplate(payloadR24())).toEqual({ ok: false, kind: "transient", code: "4", title: "Too many" });
  });

  it("live 500 sin JSON → transient", async () => {
    liveEnv();
    vi.mocked(fetch).mockResolvedValue(new Response("oops", { status: 500 }));
    expect(await sendTemplate(payloadR24())).toMatchObject({ ok: false, kind: "transient" });
  });

  it("live 131026 → permanent con código", async () => {
    liveEnv();
    vi.mocked(fetch).mockResolvedValue(
      fakeResponse(400, { error: { code: 131026, title: "Message undeliverable", message: "x" } }),
    );
    expect(await sendTemplate(payloadR24())).toEqual({
      ok: false,
      kind: "permanent",
      code: "131026",
      title: "Message undeliverable",
    });
  });

  it("código desconocido → permanent", async () => {
    liveEnv();
    vi.mocked(fetch).mockResolvedValue(fakeResponse(400, { error: { code: 999999, message: "?" } }));
    expect(await sendTemplate(payloadR24())).toMatchObject({ ok: false, kind: "permanent", code: "999999" });
  });

  it("live 190 → auth", async () => {
    liveEnv();
    vi.mocked(fetch).mockResolvedValue(fakeResponse(401, { error: { code: 190, message: "expired" } }));
    expect(await sendTemplate(payloadR24())).toMatchObject({ ok: false, kind: "auth", code: "190" });
  });

  it("HTTP 403 sin código conocido → auth", async () => {
    liveEnv();
    vi.mocked(fetch).mockResolvedValue(fakeResponse(403, {}));
    expect(await sendTemplate(payloadR24())).toMatchObject({ ok: false, kind: "auth" });
  });

  it("OK sin messages[0].id → transient", async () => {
    liveEnv();
    vi.mocked(fetch).mockResolvedValue(fakeResponse(200, { messages: [] }));
    expect(await sendTemplate(payloadR24())).toEqual({ ok: false, kind: "transient", incierto: true });
  });

  it("error de red → transient", async () => {
    liveEnv();
    vi.mocked(fetch).mockRejectedValue(new TypeError("fetch failed"));
    expect(await sendTemplate(payloadR24())).toEqual({ ok: false, kind: "transient", incierto: true });
  });

  it("timeout a los 10 s → transient", async () => {
    liveEnv();
    vi.useFakeTimers();
    vi.mocked(fetch).mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          (init as RequestInit).signal?.addEventListener("abort", () =>
            reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
          );
        }),
    );
    const pending = sendTemplate(payloadR24());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await pending).toEqual({ ok: false, kind: "transient", incierto: true });
  });

  it("el token nunca aparece en console.*", async () => {
    liveEnv();
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    vi.mocked(fetch).mockResolvedValue(fakeResponse(401, { error: { code: 190, message: `bad ${TOKEN}` } }));
    await sendTemplate(payloadR24());
    vi.mocked(fetch).mockRejectedValue(new Error("boom"));
    await sendTemplate(payloadR24());
    for (const s of spies) {
      expect(JSON.stringify(s.mock.calls)).not.toContain(TOKEN);
    }
  });
});

describe("idioma de la plantilla (WHATSAPP_TEMPLATE_LANG)", () => {
  beforeEach(() => {
    delete process.env.WHATSAPP_TEMPLATE_LANG;
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("por defecto usa 'es'", () => {
    expect(payloadR24().template.language).toEqual({ code: "es" });
  });

  it("con WHATSAPP_TEMPLATE_LANG=es_CO usa 'es_CO'", () => {
    vi.stubEnv("WHATSAPP_TEMPLATE_LANG", "es_CO");
    expect(payloadR24().template.language).toEqual({ code: "es_CO" });
  });
});
