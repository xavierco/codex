import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import { closeDb, sql } from "@/lib/db";
import { runTick } from "@/lib/whatsapp/queue";
import { GET, POST } from "@/app/api/internal/whatsapp/tick/route";

const PASSWORD = "clave-de-prueba-1";
const SECRET = "secreto-de-prueba-para-cron-123";
let clinicId = "";
let userId = "";
let counter = 0;

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  await setupClinic("Consultorio Tick", "J-10", { fullName: "Dra Tick", username: "dra-tick", password: PASSWORD });
  const user = (await userBySession(await login("dra-tick", PASSWORD)))!;
  userId = user.id;
  clinicId = user.clinicId;
}, 60_000);

afterAll(async () => {
  await closeDb();
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubEnv("WHATSAPP_ENABLED", "true");
  vi.stubEnv("WHATSAPP_MODE", "live");
  vi.stubEnv("WHATSAPP_TOKEN", "TOKEN_FALSO_DE_PRUEBA");
  vi.stubEnv("WHATSAPP_PHONE_ID", "1234567890");
  vi.stubEnv("WHATSAPP_CRON_SECRET", SECRET);
  delete process.env.WHATSAPP_TEST_ALLOWLIST;
  vi.stubGlobal("fetch", vi.fn());
  await sql("delete from wa_outbound");
  await sql("delete from appointments");
  await sql("delete from patients");
  await sql("delete from wa_optout");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const clock = (iso: string) => vi.setSystemTime(new Date(iso));

/** Responde a todas las llamadas de fetch simuladas. Nunca se llama a la red real. */
function respond(status: number, body: unknown) {
  vi.mocked(fetch).mockImplementation(
    async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }),
  );
}

async function due(startsAt: string, status = "Pendiente"): Promise<string> {
  const k = ++counter;
  const pid = randomUUID();
  await sql(
    "insert into patients (id, clinic_id, full_name, id_number, phone, whatsapp_opt_in, created_by) values ($1,$2,$3,$4,$5,true,$6)",
    [pid, clinicId, `Paciente ${k}`, `ID${k}-${pid.slice(0, 6)}`, `0414${String(k).padStart(7, "0")}`, userId],
  );
  const id = randomUUID();
  const start = new Date(startsAt);
  await sql(
    "insert into appointments (id, clinic_id, patient_id, starts_at, ends_at, reason, status, created_by) values ($1,$2,$3,$4,$5,'Control',$6,$7)",
    [id, clinicId, pid, start.toISOString(), new Date(start.getTime() + 30 * 60_000).toISOString(), status, userId],
  );
  return id;
}

async function r24(apptId: string) {
  return (
    await sql<{ status: string; wamid: string | null; error_code: string | null; attempts: number; next_attempt_at: Date | string }>(
      "select status, wamid, error_code, attempts, next_attempt_at from wa_outbound where appointment_id=$1 and kind='r24'",
      [apptId],
    )
  )[0];
}

describe("runTick: habilitación, ventana y límites", () => {
  it("deshabilitado no hace nada", async () => {
    vi.stubEnv("WHATSAPP_ENABLED", "false");
    clock("2030-03-10T08:00:00-04:00");
    await due("2030-03-11T08:00:00-04:00");
    expect(await runTick(new Date())).toEqual({ disabled: true });
    expect(fetch).not.toHaveBeenCalled();
    expect((await sql("select id from wa_outbound")).length).toBe(0);
  });

  it("22:00 Caracas no envía aunque la cita esté a 24 h", async () => {
    clock("2030-03-10T22:00:00-04:00");
    const a = await due("2030-03-11T22:00:00-04:00");
    const res = await runTick(new Date());
    expect(res.sent).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
    expect((await r24(a)).status).toBe("queued");
  });

  it("08:00 Caracas envía y guarda wamid y sent", async () => {
    clock("2030-03-10T08:00:00-04:00");
    const a = await due("2030-03-11T08:00:00-04:00");
    respond(200, { messages: [{ id: "wamid.ENV1" }] });
    const res = await runTick(new Date());
    expect(res.sent).toBe(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await r24(a)).toMatchObject({ status: "sent", wamid: "wamid.ENV1" });
  });

  it("límite de 30 por hora por consultorio: no envía si ya se llegó", async () => {
    clock("2030-03-10T08:00:00-04:00");
    for (let i = 0; i < 30; i++) {
      await sql(
        "insert into wa_outbound (id, clinic_id, kind, to_phone, appt_starts_at, template, status, wamid, sent_at) values ($1,$2,'r24','584140000000',now(),'x','sent',$3,$4)",
        [randomUUID(), clinicId, `wamid.LIM${i}`, new Date(Date.now() - 10 * 60_000).toISOString()],
      );
    }
    const a = await due("2030-03-11T08:00:00-04:00");
    const res = await runTick(new Date());
    expect(res.sent).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
    expect((await r24(a)).status).toBe("queued");
  });

  it("cita cancelada antes del envío → skipped sin llamar a la API", async () => {
    clock("2030-03-10T22:00:00-04:00");
    const a = await due("2030-03-11T22:00:00-04:00");
    await runTick(new Date());
    expect((await r24(a)).status).toBe("queued");
    await sql("update appointments set status='Cancelada' where id=$1", [a]);
    clock("2030-03-11T08:00:00-04:00");
    const res = await runTick(new Date());
    expect(res.skipped).toBeGreaterThanOrEqual(1);
    expect(fetch).not.toHaveBeenCalled();
    expect((await r24(a)).status).toBe("skipped");
  });

  it("transient: reintenta con backoff 2 y 10 min, y tras 3 intentos queda failed", async () => {
    clock("2030-03-10T08:00:00-04:00");
    const a = await due("2030-03-11T08:00:00-04:00");
    respond(429, { error: { code: 130429, title: "Rate limit" } });

    await runTick(new Date());
    let row = await r24(a);
    expect(row).toMatchObject({ status: "queued", attempts: 1 });
    expect(new Date(row.next_attempt_at).getTime()).toBe(new Date("2030-03-10T08:02:00-04:00").getTime());

    clock("2030-03-10T08:02:00-04:00");
    await runTick(new Date());
    row = await r24(a);
    expect(row).toMatchObject({ status: "queued", attempts: 2 });
    expect(new Date(row.next_attempt_at).getTime()).toBe(new Date("2030-03-10T08:12:00-04:00").getTime());

    clock("2030-03-10T08:12:00-04:00");
    await runTick(new Date());
    expect(await r24(a)).toMatchObject({ status: "failed", attempts: 3, error_code: "130429" });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("permanent: failed al primer intento con código", async () => {
    clock("2030-03-10T08:00:00-04:00");
    const a = await due("2030-03-11T08:00:00-04:00");
    respond(400, { error: { code: 131026, title: "Undeliverable" } });
    await runTick(new Date());
    expect(await r24(a)).toMatchObject({ status: "failed", error_code: "131026", attempts: 1 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("auth: failed, detiene el tick y no reintenta durante 30 min", async () => {
    clock("2030-03-10T08:00:00-04:00");
    const a = await due("2030-03-11T08:00:00-04:00");
    respond(401, { error: { code: 190, message: "token caducado" } });
    expect(await runTick(new Date())).toMatchObject({ halted: "auth" });
    expect(await r24(a)).toMatchObject({ status: "failed", error_code: "190" });

    clock("2030-03-10T08:10:00-04:00");
    const b = await due("2030-03-11T09:00:00-04:00");
    expect(await runTick(new Date())).toMatchObject({ halted: "auth" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await r24(b))?.status ?? "none").not.toBe("sent");
  });
});

describe("ruta POST /api/internal/whatsapp/tick", () => {
  const req = (auth?: string) =>
    new Request("http://localhost/api/internal/whatsapp/tick", {
      method: "POST",
      headers: auth === undefined ? {} : { authorization: auth },
    });

  it("sin secreto configurado responde 503", async () => {
    vi.stubEnv("WHATSAPP_CRON_SECRET", "");
    expect((await POST(req(`Bearer ${SECRET}`))).status).toBe(503);
  });

  it("sin cabecera o con secreto malo responde 401 y no ejecuta el tick", async () => {
    expect((await POST(req())).status).toBe(401);
    expect((await POST(req("Bearer incorrecto"))).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("con secreto bueno responde JSON de contadores sin teléfonos ni nombres", async () => {
    clock("2030-03-12T08:00:00-04:00");
    await due("2030-03-13T08:00:00-04:00");
    respond(200, { messages: [{ id: "wamid.RUTA1" }] });
    const res = await POST(req(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ sent: 1 });
    expect(text).not.toMatch(/58414\d{7}/);
    expect(text).not.toMatch(/0414\d{7}/);
    expect(text).not.toContain("Paciente");
  });

  it("GET responde 405", async () => {
    expect((await GET()).status).toBe(405);
  });
});
