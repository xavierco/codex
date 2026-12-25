import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import { closeDb, sql } from "@/lib/db";
import { enqueueCancel, enqueueDue, runTick } from "@/lib/whatsapp/queue";

const PASSWORD = "clave-de-prueba-1";
const HOUR = 3_600_000;
let clinicId = "";
let userId = "";
let counter = 0;

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  await setupClinic("Consultorio Cola", "J-9", { fullName: "Dra Cola", username: "dra-cola", password: PASSWORD });
  const user = (await userBySession(await login("dra-cola", PASSWORD)))!;
  userId = user.id;
  clinicId = user.clinicId;
}, 60_000);

afterAll(async () => {
  await closeDb();
});

beforeEach(async () => {
  vi.stubEnv("WHATSAPP_ENABLED", "true");
  delete process.env.WHATSAPP_TEST_ALLOWLIST;
  await sql("delete from wa_outbound");
  await sql("delete from appointments");
  await sql("delete from patients");
  await sql("delete from wa_optout");
});

afterEach(() => {
  vi.unstubAllEnvs();
  delete process.env.WHATSAPP_TEST_ALLOWLIST;
});

/** Paciente con teléfono móvil válido (58414…) salvo que se indique otra cosa. */
async function patient(o: { phone?: string | null; guardianPhone?: string | null; optIn?: boolean | null } = {}) {
  const k = ++counter;
  const local = String(k).padStart(7, "0");
  const id = randomUUID();
  const phone = o.phone === undefined ? `0414${local}` : o.phone;
  await sql(
    "insert into patients (id, clinic_id, full_name, id_number, phone, guardian_name, guardian_phone, whatsapp_opt_in, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    [id, clinicId, `Paciente ${k}`, `ID${k}-${id.slice(0, 6)}`, phone, "Representante", o.guardianPhone ?? null, o.optIn === undefined ? true : o.optIn, userId],
  );
  return { id, wa: `58414${local}` };
}

async function appt(patientId: string, startsAt: Date, status = "Pendiente"): Promise<string> {
  const id = randomUUID();
  await sql(
    "insert into appointments (id, clinic_id, patient_id, starts_at, ends_at, reason, status, created_by) values ($1,$2,$3,$4,$5,'Control',$6,$7)",
    [id, clinicId, patientId, startsAt.toISOString(), new Date(startsAt.getTime() + 30 * 60_000).toISOString(), status, userId],
  );
  return id;
}

async function outboundFor(apptId: string) {
  return sql<{ kind: string; status: string; to_phone: string }>("select kind, status, to_phone from wa_outbound where appointment_id=$1 order by kind", [apptId]);
}

describe("enqueueDue", () => {
  it("deshabilitado no encola nada", async () => {
    vi.stubEnv("WHATSAPP_ENABLED", "false");
    const p = await patient();
    await appt(p.id, new Date(Date.now() + 24 * HOUR));
    expect(await enqueueDue(new Date())).toEqual({ r24: 0, r2: 0 });
    expect((await sql("select id from wa_outbound")).length).toBe(0);
  });

  it("encola r24 una sola vez aunque se llame dos veces", async () => {
    const now = new Date();
    const p = await patient();
    const a = await appt(p.id, new Date(now.getTime() + 24 * HOUR));
    expect(await enqueueDue(now)).toEqual({ r24: 1, r2: 0 });
    expect(await enqueueDue(now)).toEqual({ r24: 0, r2: 0 });
    const rows = await outboundFor(a);
    expect(rows).toEqual([{ kind: "r24", status: "queued", to_phone: p.wa }]);
  });

  it("encola r2 entre 1 h 30 y 2 h 30 antes, y no fuera de esa franja", async () => {
    const now = new Date();
    const p = await patient();
    const near = await appt(p.id, new Date(now.getTime() + 2 * HOUR));
    const far = await appt((await patient()).id, new Date(now.getTime() + 5 * HOUR));
    expect(await enqueueDue(now)).toEqual({ r24: 0, r2: 1 });
    expect((await outboundFor(near)).map((r) => r.kind)).toEqual(["r2"]);
    expect(await outboundFor(far)).toEqual([]);
  });

  it("no encola sin opt_in, con teléfono inválido, con baja ni con opt_in nulo", async () => {
    const now = new Date();
    const at = new Date(now.getTime() + 24 * HOUR);
    const noOptIn = await patient({ optIn: false });
    const nullOptIn = await patient({ optIn: null });
    const badPhone = await patient({ phone: "0212-5551234" });
    const optedOut = await patient();
    await sql("insert into wa_optout (phone, source) values ($1,'whatsapp')", [optedOut.wa]);
    const ok = await patient();
    const a1 = await appt(noOptIn.id, at);
    const a2 = await appt(nullOptIn.id, at);
    const a3 = await appt(badPhone.id, at);
    const a4 = await appt(optedOut.id, at);
    const a5 = await appt(ok.id, at);
    expect(await enqueueDue(now)).toEqual({ r24: 1, r2: 0 });
    for (const a of [a1, a2, a3, a4]) expect(await outboundFor(a)).toEqual([]);
    expect((await outboundFor(a5)).map((r) => r.kind)).toEqual(["r24"]);
  });

  it("con WHATSAPP_TEST_ALLOWLIST solo encola para los números de la lista", async () => {
    const now = new Date();
    const at = new Date(now.getTime() + 24 * HOUR);
    const allowed = await patient();
    const other = await patient();
    await appt(other.id, at);
    const a = await appt(allowed.id, at);
    vi.stubEnv("WHATSAPP_TEST_ALLOWLIST", `0${allowed.wa.slice(2)}`);
    expect(await enqueueDue(now)).toEqual({ r24: 1, r2: 0 });
    expect((await outboundFor(a)).map((r) => r.to_phone)).toEqual([allowed.wa]);
  });

  it("con allowlist definida pero vacía no encola nada", async () => {
    const now = new Date();
    const p = await patient();
    await appt(p.id, new Date(now.getTime() + 24 * HOUR));
    vi.stubEnv("WHATSAPP_TEST_ALLOWLIST", "");
    expect(await enqueueDue(now)).toEqual({ r24: 0, r2: 0 });
  });

  it("usa el teléfono del representante solo cuando el paciente no tiene teléfono", async () => {
    const now = new Date();
    const at = new Date(now.getTime() + 24 * HOUR);
    const minor = await patient({ phone: null, guardianPhone: "0414" + "9000001" });
    const a = await appt(minor.id, at);
    expect(await enqueueDue(now)).toEqual({ r24: 1, r2: 0 });
    expect((await outboundFor(a))[0].to_phone).toBe("584149000001");
  });

  it("no encola si el nombre del consultorio está vacío", async () => {
    const now = new Date();
    const p = await patient();
    await appt(p.id, new Date(now.getTime() + 24 * HOUR));
    await sql("update clinics set name='   ' where id=$1", [clinicId]);
    try {
      expect(await enqueueDue(now)).toEqual({ r24: 0, r2: 0 });
    } finally {
      await sql("update clinics set name='Consultorio Cola' where id=$1", [clinicId]);
    }
  });
});

describe("enqueueCancel", () => {
  async function sentReminder(apptId: string, patientId: string, wa: string, kind = "r24") {
    await sql(
      "insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, status, wamid, sent_at) select $1,$2,$3,$4,$5,$6,starts_at,'recordatorio','sent',$7,now() from appointments where id=$3",
      [randomUUID(), clinicId, apptId, patientId, kind, wa, `wamid.${randomUUID()}`],
    );
  }

  it("marca como skipped el recordatorio en cola y no encola cancelación si nunca se envió nada", async () => {
    const now = new Date();
    const p = await patient();
    const a = await appt(p.id, new Date(now.getTime() + 24 * HOUR));
    await enqueueDue(now);
    expect(await enqueueCancel(a)).toBe(0);
    expect((await outboundFor(a)).map((r) => [r.kind, r.status])).toEqual([["r24", "skipped"]]);
  });

  it("encola cancelación si ya se envió un recordatorio y el paciente tiene opt_in", async () => {
    const p = await patient();
    const a = await appt(p.id, new Date(Date.now() + 24 * HOUR), "Cancelada");
    await sentReminder(a, p.id, p.wa);
    expect(await enqueueCancel(a)).toBe(1);
    expect((await outboundFor(a)).map((r) => [r.kind, r.status])).toContainEqual(["cancel", "queued"]);
  });

  it("no encola cancelación sin opt_in", async () => {
    const p = await patient({ optIn: false });
    const a = await appt(p.id, new Date(Date.now() + 24 * HOUR), "Cancelada");
    await sentReminder(a, p.id, p.wa);
    expect(await enqueueCancel(a)).toBe(0);
  });
});

describe("la lista de prueba también manda al enviar", () => {
  /** Un día posterior al reloj real (la cola marca «listo para salir» con la hora real), a las 11:00 de Caracas. */
  const manana = () => {
    const d = new Date(Date.now() + 30 * 24 * HOUR);
    d.setUTCHours(15, 0, 0, 0);
    return d;
  };
  /** Un recordatorio en cola y una «cancelada» nacida de otro ya enviado, ambos encolados sin lista. */
  async function dosEnCola(now: Date) {
    const at = new Date(now.getTime() + 24 * HOUR);
    const uno = await patient();
    const otro = await patient();
    const conRecordatorio = await appt(uno.id, at);
    const cancelada = await appt(otro.id, at);
    expect(await enqueueDue(now)).toEqual({ r24: 2, r2: 0 });
    await sql("update wa_outbound set status='sent', sent_at=$2::timestamptz where appointment_id=$1", [cancelada, new Date(now.getTime() - 2 * HOUR).toISOString()]);
    await sql("update appointments set status='Cancelada' where id=$1", [cancelada]);
    expect(await enqueueCancel(cancelada)).toBe(1);
    return { uno, otro, conRecordatorio, cancelada };
  }
  const estados = async (a: string) => (await outboundFor(a)).map((r) => `${r.kind}:${r.status}`);

  it("lista sin definir: salen como siempre", async () => {
    const now = manana();
    const c = await dosEnCola(now);
    expect((await runTick(now)).sent).toBe(2);
    expect(await estados(c.conRecordatorio)).toEqual(["r24:sent"]);
    expect(await estados(c.cancelada)).toEqual(["cancel:sent", "r24:sent"]);
  });

  it("una fila ya encolada a un número fuera de la lista no sale", async () => {
    const now = manana();
    const c = await dosEnCola(now);
    vi.stubEnv("WHATSAPP_TEST_ALLOWLIST", c.otro.wa);
    expect(await runTick(now)).toMatchObject({ sent: 1, skipped: 1, failed: 0 });
    expect(await estados(c.conRecordatorio)).toEqual(["r24:skipped"]);
    expect(await estados(c.cancelada)).toEqual(["cancel:sent", "r24:sent"]);
  });

  it("«cita cancelada» de un recordatorio anterior a un número fuera de la lista no sale", async () => {
    const now = manana();
    const c = await dosEnCola(now);
    vi.stubEnv("WHATSAPP_TEST_ALLOWLIST", c.uno.wa);
    expect(await runTick(now)).toMatchObject({ sent: 1, skipped: 1 });
    expect(await estados(c.conRecordatorio)).toEqual(["r24:sent"]);
    expect(await estados(c.cancelada)).toEqual(["cancel:skipped", "r24:sent"]);
  });

  it("lista vacía: no se envía a nadie", async () => {
    const now = manana();
    const c = await dosEnCola(now);
    vi.stubEnv("WHATSAPP_TEST_ALLOWLIST", "");
    expect(await runTick(now)).toMatchObject({ sent: 0, skipped: 2 });
    expect(await estados(c.conRecordatorio)).toEqual(["r24:skipped"]);
    expect(await estados(c.cancelada)).toEqual(["cancel:skipped", "r24:sent"]);
  });
});
