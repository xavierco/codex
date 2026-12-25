import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import { createAppointment, changeStatus } from "@/lib/appointments";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { createPatient } from "@/lib/patients";
import { daySchedule } from "@/lib/schedule";
import { currentUser } from "@/lib/session";
import { caracasInstant } from "@/lib/time";
import { GET } from "@/app/api/agenda/disponibilidad/route";

vi.mock("@/lib/session", () => ({ currentUser: vi.fn() }));

// 2027-03-10 es miércoles, sin feriado. Horario por defecto: lunes a viernes 08:00–17:00, descanso 12:00–13:00.
const day = "2027-03-10";
let dentist: User;
let patientId = "";

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  await setupClinic("Consultorio Disponibilidad", "", { fullName: "Dra Ficticia", username: "dra-disp", password: "clave-de-prueba-1" });
  dentist = (await userBySession(await login("dra-disp", "clave-de-prueba-1")))!;
  patientId = await createPatient(dentist, { full_name: "Ana Ficticia Prueba" });
}, 60_000);

afterAll(async () => {
  await closeDb();
});

const before = new Date("2027-03-01T12:00:00Z");

describe("disponibilidad del día", () => {
  it("sin citas ofrece inicios cada 15 minutos dentro del horario y fuera del descanso", async () => {
    const s = await daySchedule(dentist, day, 10, before);
    expect(s).toMatchObject({ date: day, closed: false, open: "08:00", close: "17:00", busy: [] });
    expect(s.free[0]).toBe("08:00");
    expect(s.free).toContain("08:15");
    expect(s.free).toContain("13:00");
    expect(s.free).not.toContain("12:00");
    expect(s.free.at(-1)).toBe("16:45");
    expect(s.free.every((t) => /^\d{2}:(00|15|30|45)$/.test(t))).toBe(true);
  });

  it("una cita 09:00–09:45 bloquea los inicios que se solapan y deja caber la duración antes del cierre", async () => {
    await createAppointment(dentist, { patientId }, { date: day, time: "09:00", minutes: 45, reason: "Control" });
    const s = await daySchedule(dentist, day, 45, before);
    expect(s.busy).toEqual([{ start: "09:00", end: "09:45", patient: "Ana" }]);
    for (const t of ["09:00", "09:15", "09:30"]) expect(s.free).not.toContain(t);
    expect(s.free).toContain("09:45");
    expect(s.free).toContain("08:15");
    expect(s.free).not.toContain("08:30");
    expect(s.free).toContain("16:15");
    expect(s.free).not.toContain("16:30");
  });

  it("una cita cancelada no bloquea", async () => {
    const id = (await sql<{ id: string }>("select id from appointments where clinic_id=$1 and starts_at=$2", [dentist.clinicId, caracasInstant(day, "09:00")!.toISOString()]))[0].id;
    await sql("update appointments set status='Cancelada' where id=$1", [id]);
    const s = await daySchedule(dentist, day, 45, before);
    expect(s.busy).toEqual([]);
    expect(s.free).toContain("09:00");
    await sql("update appointments set status='Pendiente' where id=$1", [id]);
  });

  it("al reprogramar, la propia cita no bloquea su hueco", async () => {
    const id = (await sql<{ id: string }>("select id from appointments where clinic_id=$1 and starts_at=$2", [dentist.clinicId, caracasInstant(day, "09:00")!.toISOString()]))[0].id;
    const s = await daySchedule(dentist, day, 45, before, id);
    expect(s.busy).toEqual([]);
    expect(s.free).toContain("09:00");
    expect(s.free).toContain("09:30");
  });

  it("un día sin horario de atención queda cerrado", async () => {
    expect(await daySchedule(dentist, "2027-03-13", 45, before)).toEqual({
      date: "2027-03-13", closed: true, reason: "Cerrado ese día", busy: [], free: [],
    });
  });

  it("un feriado nacional queda cerrado", async () => {
    // 2027-02-08 es lunes de carnaval.
    expect(await daySchedule(dentist, "2027-02-08", 45, before)).toMatchObject({ closed: true, reason: "Feriado", free: [] });
  });

  it("hoy excluye los inicios pasados", async () => {
    const now = caracasInstant(day, "10:00")!;
    const s = await daySchedule(dentist, day, 15, now);
    expect(s.free[0]).toBe("10:00");
    expect(s.free).not.toContain("09:45");
  });

  it("rechaza duraciones fuera de rango", async () => {
    await expect(daySchedule(dentist, day, 5, before)).rejects.toThrow("La duración no es válida.");
    await expect(daySchedule(dentist, day, 481, before)).rejects.toThrow("La duración no es válida.");
  });
});

describe("ruta GET /api/agenda/disponibilidad", () => {
  const url = (query: string) => new Request(`http://localhost/api/agenda/disponibilidad?${query}`);

  it("responde 401 sin sesión", async () => {
    vi.mocked(currentUser).mockResolvedValueOnce(null);
    expect((await GET(url(`fecha=${day}`))).status).toBe(401);
  });

  it("responde 400 con parámetros inválidos", async () => {
    vi.mocked(currentUser).mockResolvedValue(dentist);
    expect((await GET(url("fecha=2027-02-30"))).status).toBe(400);
    expect((await GET(url("fecha=ayer"))).status).toBe(400);
    expect((await GET(url(`fecha=${day}&min=abc`))).status).toBe(400);
    expect((await GET(url(`fecha=${day}&min=5`))).status).toBe(400);
  });

  it("responde JSON sin caché y usa 45 minutos por defecto", async () => {
    vi.mocked(currentUser).mockResolvedValue(dentist);
    const res = await GET(url(`fecha=${day}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body.date).toBe(day);
    expect(body.busy).toEqual([{ start: "09:00", end: "09:45", patient: "Ana" }]);
    expect(body.free).toContain("09:45");
    expect(body.free).not.toContain("09:30");
  });

  it("acepta ignorar=<id> y excluye esa cita; rechaza ids con caracteres no válidos", async () => {
    vi.mocked(currentUser).mockResolvedValue(dentist);
    const id = (await sql<{ id: string }>("select id from appointments where clinic_id=$1 and starts_at=$2", [dentist.clinicId, caracasInstant(day, "09:00")!.toISOString()]))[0].id;
    const res = await GET(url(`fecha=${day}&min=45&ignorar=${id}`));
    expect(res.status).toBe(200);
    expect((await res.json()).busy).toEqual([]);
    expect((await GET(url(`fecha=${day}&ignorar=a%20b%3Cx`))).status).toBe(400);
  });
});
