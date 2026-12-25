import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET, POST } from "@/app/api/whatsapp/webhook/route";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import { createAppointment } from "@/lib/appointments";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { createPatient } from "@/lib/patients";

const SECRET = "secreto-de-prueba";
const TOKEN = "token-de-prueba";
const URL_WH = "http://localhost/api/whatsapp/webhook";
const password = "clave-de-prueba-1";
let dentist: User;
let clinicId: string;
let seq = 0;
let day = 0;

const nextDate = () => {
  day++;
  return `2029-${String(1 + Math.floor(day / 28)).padStart(2, "0")}-${String(1 + (day % 28)).padStart(2, "0")}`;
};
const sign = (body: string, secret = SECRET) => "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
const post = (body: string, headers: Record<string, string> = {}) =>
  POST(new Request(URL_WH, { method: "POST", headers: { "content-type": "application/json", ...headers }, body }));
const signedPost = (body: string) => post(body, { "x-hub-signature-256": sign(body) });
const envelope = (value: Record<string, unknown>) =>
  JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value }] }] });
const textMsg = (id: string, from: string, body: string, contextWamid?: string) => ({
  id, from, type: "text", text: { body }, ...(contextWamid ? { context: { id: contextWamid } } : {}),
});
const buttonMsg = (id: string, from: string, outId: string, action: string) => ({
  id, from, type: "button", button: { payload: `o:${outId}:${action}`, text: action },
});
const statusOf = async (id: string) => (await sql<{ status: string }>("select status from appointments where id=$1", [id]))[0].status;
const inboundRows = (key: string) =>
  sql<{ action: string; needs_review: boolean }>("select action, needs_review from wa_inbound where event_key=$1", [key]);

type Fx = { from: string; patientId: string; apptId: string; outId: string; wamid: string };

/** Paciente con teléfono único, cita con starts_at relativo a now() y recordatorio enviado (opcional). */
async function fixture(interval: string, status = "Pendiente", sent = true): Promise<Fx> {
  seq++;
  const local = String(seq).padStart(7, "0");
  const phone = `0414${local}`;
  const from = `58${phone.slice(1)}`;
  const patientId = await createPatient(dentist, { full_name: `Paciente ${seq}`, id_type: "V", id_number: `7${local}`, birth_date: "1990-01-01", phone });
  const apptId = await createAppointment(dentist, { patientId }, { date: nextDate(), time: "09:00", minutes: 30, reason: "Control" });
  await sql("update appointments set starts_at = now() + $2::interval, status = $3 where id = $1", [apptId, interval, status]);
  const outId = `wa-out-${local}`;
  const wamid = `wamid.out${local}`;
  if (sent) {
    await sql(
      "insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, status, wamid) values ($1,$2,$3,$4,'r24',$5,(select starts_at from appointments where id=$3),'recordatorio','sent',$6)",
      [outId, clinicId, apptId, patientId, from, wamid],
    );
  }
  return { from, patientId, apptId, outId, wamid };
}

async function addAppt(fx: Fx, interval: string): Promise<string> {
  const id = await createAppointment(dentist, { patientId: fx.patientId }, { date: nextDate(), time: "09:00", minutes: 30, reason: "Segunda" });
  await sql("update appointments set starts_at = now() + $2::interval, status='Pendiente' where id=$1", [id, interval]);
  return id;
}

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  process.env.WHATSAPP_APP_SECRET = SECRET;
  process.env.WHATSAPP_VERIFY_TOKEN = TOKEN;
  await setupClinic("Consultorio Webhook", "J-7", { fullName: "Dra Webhook", username: "dra", password });
  dentist = (await userBySession(await login("dra", password)))!;
  clinicId = (await sql<{ id: string }>("select id from clinics limit 1"))[0].id;
}, 60_000);

afterAll(async () => {
  await closeDb();
});

describe("GET verificación", () => {
  it("token correcto devuelve el challenge como text/plain", async () => {
    const res = await GET(new Request(`${URL_WH}?hub.mode=subscribe&hub.verify_token=${TOKEN}&hub.challenge=12345`));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(await res.text()).toBe("12345");
  });

  it("token incorrecto → 403", async () => {
    const res = await GET(new Request(`${URL_WH}?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=1`));
    expect(res.status).toBe(403);
  });

  it("modo distinto de subscribe → 403", async () => {
    const res = await GET(new Request(`${URL_WH}?hub.mode=unsubscribe&hub.verify_token=${TOKEN}&hub.challenge=1`));
    expect(res.status).toBe(403);
  });

  it("sin WHATSAPP_VERIFY_TOKEN definido → siempre 403", async () => {
    const saved = process.env.WHATSAPP_VERIFY_TOKEN;
    delete process.env.WHATSAPP_VERIFY_TOKEN;
    try {
      const res = await GET(new Request(`${URL_WH}?hub.mode=subscribe&hub.verify_token=&hub.challenge=1`));
      expect(res.status).toBe(403);
    } finally {
      process.env.WHATSAPP_VERIFY_TOKEN = saved;
    }
  });
});

describe("POST firma y tamaño", () => {
  const body = envelope({ messages: [] });

  it("sin WHATSAPP_APP_SECRET → 503", async () => {
    const saved = process.env.WHATSAPP_APP_SECRET;
    delete process.env.WHATSAPP_APP_SECRET;
    try {
      expect((await signedPost(body)).status).toBe(503);
    } finally {
      process.env.WHATSAPP_APP_SECRET = saved;
    }
  });

  it("firma válida → 200 {ok:true}", async () => {
    const res = await signedPost(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("firma con otro secreto → 401", async () => {
    expect((await post(body, { "x-hub-signature-256": sign(body, "otro") })).status).toBe(401);
  });

  it("firma de distinta longitud → 401", async () => {
    expect((await post(body, { "x-hub-signature-256": "sha256=abc" })).status).toBe(401);
  });

  it("firma ausente → 401", async () => {
    expect((await post(body)).status).toBe(401);
  });

  it("JSON inválido con firma válida → 400", async () => {
    const bad = "{no-json";
    expect((await post(bad, { "x-hub-signature-256": sign(bad) })).status).toBe(400);
  });

  it("cuerpo mayor de 1048576 bytes → 413", async () => {
    const big = JSON.stringify({ pad: "a".repeat(1_048_600) });
    expect((await post(big, { "x-hub-signature-256": sign(big) })).status).toBe(413);
  });

  it("cuerpo válido firmado de ~300 KB → 200", async () => {
    const body = JSON.stringify({ object: "whatsapp_business_account", entry: [], pad: "a".repeat(300_000) });
    const res = await signedPost(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});

describe("eventos de mensajes", () => {
  it("idempotencia: mismo wamid dos veces → una fila y una sola acción", async () => {
    const f = await fixture("2 hours");
    const body = envelope({ messages: [buttonMsg("wamid.dup-1", f.from, f.outId, "confirm")] });
    await signedPost(body);
    expect(await statusOf(f.apptId)).toBe("Confirmada");
    await sql("update appointments set status='Pendiente' where id=$1", [f.apptId]);
    expect((await signedPost(body)).status).toBe(200);
    expect(await statusOf(f.apptId)).toBe("Pendiente");
    expect((await sql("select 1 from wa_inbound where event_key='wamid.dup-1'")).length).toBe(1);
  });

  it("botón confirm cambia Pendiente → Confirmada", async () => {
    const f = await fixture("3 hours");
    await signedPost(envelope({ messages: [buttonMsg("wamid.btn-1", f.from, f.outId, "confirm")] }));
    expect(await statusOf(f.apptId)).toBe("Confirmada");
    expect((await inboundRows("wamid.btn-1"))[0]).toMatchObject({ action: "confirm", needs_review: false });
  });

  it("texto 'camino' pone En camino el mismo día y dentro de la ventana", async () => {
    const f = await fixture("5 minutes");
    // El webhook compara con now() de la base de datos (no con Date de JS), así que fijar el reloj de JS no basta.
    // Se evita la medianoche de Caracas: a las 23:xx la cita va 5 min antes (mismo día y dentro de 3 h); en otro caso, 5 min después.
    await sql(
      "update appointments set starts_at = now() + (case when extract(hour from now() at time zone 'America/Caracas') = 23 then interval '-5 minutes' else interval '5 minutes' end) where id=$1",
      [f.apptId],
    );
    await signedPost(envelope({ messages: [textMsg("wamid.cam-1", f.from, "Estoy en camino")] }));
    expect(await statusOf(f.apptId)).toBe("En camino");
  });

  it("'no' → needs_review sin cambiar la cita", async () => {
    const f = await fixture("2 hours");
    await signedPost(envelope({ messages: [buttonMsg("wamid.no-1", f.from, f.outId, "no")] }));
    expect(await statusOf(f.apptId)).toBe("Pendiente");
    expect((await inboundRows("wamid.no-1"))[0]).toMatchObject({ action: "no_review", needs_review: true });
  });

  it("'stop' crea la baja y apaga whatsapp_opt_in; 'alta' la quita", async () => {
    const f = await fixture("2 hours");
    await signedPost(envelope({ messages: [textMsg("wamid.stop-1", f.from, "STOP")] }));
    expect((await sql("select 1 from wa_optout where phone=$1", [f.from])).length).toBe(1);
    const [p] = await sql<{ whatsapp_opt_in: boolean }>("select whatsapp_opt_in from patients where id=$1", [f.patientId]);
    expect(p.whatsapp_opt_in).toBe(false);
    await signedPost(envelope({ messages: [textMsg("wamid.alta-1", f.from, "alta")] }));
    expect((await sql("select 1 from wa_optout where phone=$1", [f.from])).length).toBe(0);
  });

  it("dos citas del mismo teléfono con texto libre → needs_review sin cambios", async () => {
    const f = await fixture("2 hours");
    await addAppt(f, "10 hours");
    await signedPost(envelope({ messages: [textMsg("wamid.two-1", f.from, "camino")] }));
    expect((await inboundRows("wamid.two-1"))[0]).toMatchObject({ needs_review: true });
    expect(await statusOf(f.apptId)).toBe("Pendiente");
  });

  it("una cita Cancelada nunca se pisa", async () => {
    const f = await fixture("3 hours", "Cancelada");
    await signedPost(envelope({ messages: [buttonMsg("wamid.canc-1", f.from, f.outId, "confirm")] }));
    expect(await statusOf(f.apptId)).toBe("Cancelada");
  });
});

describe("eventos de estado", () => {
  it("status failed guarda error_code y error_title en wa_outbound", async () => {
    const f = await fixture("2 hours");
    const body = envelope({ statuses: [{ id: f.wamid, status: "failed", errors: [{ code: 131047, title: "Fuera de ventana" }] }] });
    expect((await signedPost(body)).status).toBe(200);
    const [o] = await sql<{ status: string; error_code: string; error_title: string }>(
      "select status, error_code, error_title from wa_outbound where id=$1", [f.outId]);
    expect(o).toEqual({ status: "failed", error_code: "131047", error_title: "Fuera de ventana" });
  });

  it("un estado anterior no retrocede (read y luego sent)", async () => {
    const f = await fixture("2 hours");
    await signedPost(envelope({ statuses: [{ id: f.wamid, status: "read" }] }));
    await signedPost(envelope({ statuses: [{ id: f.wamid, status: "sent" }] }));
    const [o] = await sql<{ status: string }>("select status from wa_outbound where id=$1", [f.outId]);
    expect(o.status).toBe("read");
  });

  const outStatus = async (outId: string) => (await sql<{ status: string }>("select status from wa_outbound where id=$1", [outId]))[0].status;
  const st = (wamid: string, status: string) => envelope({ statuses: [{ id: wamid, status }] });

  it("sent tardío tras delivered → sin cambio", async () => {
    const f = await fixture("2 hours");
    await signedPost(st(f.wamid, "delivered"));
    await signedPost(st(f.wamid, "sent"));
    expect(await outStatus(f.outId)).toBe("delivered");
  });

  it("delivered tardío tras failed → sin cambio", async () => {
    const f = await fixture("2 hours");
    await signedPost(st(f.wamid, "failed"));
    await signedPost(st(f.wamid, "delivered"));
    expect(await outStatus(f.outId)).toBe("failed");
  });

  it("failed tras sent → cambia a failed", async () => {
    const f = await fixture("2 hours");
    await signedPost(st(f.wamid, "failed"));
    expect(await outStatus(f.outId)).toBe("failed");
  });

  it("failed tras read → sin cambio", async () => {
    const f = await fixture("2 hours");
    await signedPost(st(f.wamid, "read"));
    await signedPost(st(f.wamid, "failed"));
    expect(await outStatus(f.outId)).toBe("read");
  });

  it("played se trata como read (sin estado nuevo) y no da error", async () => {
    const f = await fixture("2 hours");
    const res = await signedPost(st(f.wamid, "played"));
    expect(res.status).toBe(200);
    expect(await outStatus(f.outId)).toBe("read");
  });
});

describe("mensajes sin from (nombre de usuario)", () => {
  it("botón sin from y con from_user_id → 200, needs_review, no_phone, cita intacta", async () => {
    const f = await fixture("2 hours");
    const msg = { id: "wamid.nofrom-1", from_user_id: "US.abc123", type: "button", button: { payload: `o:${f.outId}:confirm`, text: "confirm" } };
    const res = await signedPost(envelope({ messages: [msg] }));
    expect(res.status).toBe(200);
    expect((await inboundRows("wamid.nofrom-1"))[0]).toMatchObject({ action: "no_phone", needs_review: true });
    expect(await statusOf(f.apptId)).toBe("Pendiente");
  });
});
