import { beforeAll, describe, expect, it, vi } from "vitest";
import { messageText } from "../src/lib/messages";

const sesion = vi.hoisted(() => ({ token: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "odonto_sesion" && sesion.token ? { value: sesion.token } : undefined), set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRIGE ${u}`); }, notFound: () => { throw new Error("NO EXISTE"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { DELETE, PATCH } from "@/app/api/clinic/branches/[id]/route";
import { GET, POST } from "@/app/api/clinic/branches/route";
import { addAssistant, createSession, setupClinic, userBySession } from "@/lib/accounts";
import { appointmentById, appointmentsOn, createAppointment, reschedule } from "@/lib/appointments";
import type { Branch } from "@/lib/branches";
import type { User } from "@/lib/core";
import { sql } from "@/lib/db";

let dueno: User;
let paciente = "";
const tokens = { dueno: "", asistente: "" };

const req = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://x/api/clinic/branches", { method, headers: { "content-type": "application/json", host: "x", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const at = (id: string) => ({ params: Promise.resolve({ id }) });
const list = async () => ((await (await GET()).json()) as { branches: Branch[] }).branches;
const create = async (body: object) => ((await (await POST(req("POST", body))).json()) as { branch: Branch }).branch;
const defaults = async () => (await list()).filter((b) => b.is_default).map((b) => b.name);
const slot = (time: string, branchId?: string) => ({ date: "2027-03-10", time, minutes: 30, reason: "Control", branchId, otraEseDia: "2027-03-10" });

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  const id = await setupClinic("Consultorio Sedes", "", { fullName: "Dra. Dueña", username: "duena", password: "clave-larga-1" });
  tokens.dueno = await createSession(id);
  dueno = (await userBySession(tokens.dueno))!;
  await addAssistant(dueno, { fullName: "Ana Asistente", username: "ana", password: "clave-larga-2" });
  tokens.asistente = await createSession((await sql<{ id: string }>("select id from users where username='ana'"))[0].id);
  await sql("insert into clinics (id, name) values ('cli_b','Otro')");
  await sql("insert into clinic_branches (id, clinic_id, name, is_default) values ('ajena','cli_b','Ajena',true)");
  paciente = "pac_sedes";
  await sql("insert into patients (id, clinic_id, full_name, created_by) values ($1,$2,'Paciente Prueba',$3)", [paciente, dueno.clinicId, dueno.id]);
  sesion.token = tokens.dueno;
});

describe("API de sedes", () => {
  let centro: Branch, este: Branch;

  it("la primera es la principal; marcar otra desmarca las demás y el orden respeta la principal", async () => {
    centro = await create({ name: "Centro", address: "Av. Uno" });
    expect(centro.is_default).toBe(true);
    este = await create({ name: "Este", sort_order: 1, is_default: true });
    expect(await defaults()).toEqual(["Este"]);
    expect((await list()).map((b) => b.name)).toEqual(["Este", "Centro"]);
    expect((await PATCH(req("PATCH", { is_default: true, phone: "0212-5550000" }), at(centro.id))).status).toBe(200);
    expect(await defaults()).toEqual(["Centro"]);
  });

  it("valida, no toca sedes ajenas, rechaza otro origen y a quien no administra", async () => {
    for (const body of [{}, { name: "  " }, { name: "x".repeat(81) }, { name: "A", sort_order: -1 }, { name: "A", is_default: "si" }]) {
      expect((await POST(req("POST", body))).status, JSON.stringify(body)).toBe(400);
    }
    expect((await PATCH(req("PATCH", { name: "Robada" }), at("ajena"))).status).toBe(404);
    expect((await DELETE(req("DELETE"), at("ajena"))).status).toBe(404);
    expect((await POST(req("POST", { name: "Z" }, { origin: "http://malo.example" }))).status).toBe(403);
    expect((await DELETE(req("DELETE", undefined, { "sec-fetch-site": "cross-site" }), at(este.id))).status).toBe(403);
    sesion.token = tokens.asistente;
    expect((await GET()).status).toBe(200);
    expect((await POST(req("POST", { name: "Z" }))).status).toBe(403);
    sesion.token = tokens.dueno;
    expect(await list()).toHaveLength(2);
  });

  it("las citas validan la sede, la conservan al reprogramar y se filtran por ella", async () => {
    await expect(createAppointment(dueno, { patientId: paciente }, slot("08:00", "ajena"))).rejects.toThrow("no está disponible");
    const id = await createAppointment(dueno, { patientId: paciente }, slot("09:00", este.id));
    await createAppointment(dueno, { patientId: paciente }, slot("10:00", centro.id));
    expect(await appointmentById(dueno, id)).toMatchObject({ branch_id: este.id, branch_name: "Este" });
    expect(await appointmentsOn(dueno, "2027-03-10", este.id)).toHaveLength(1);
    expect(await appointmentsOn(dueno, "2027-03-10")).toHaveLength(2);
    const movida = await reschedule(dueno, id, slot("11:00"));
    expect((await appointmentById(dueno, movida))!.branch_id).toBe(este.id);
    const cambiada = await reschedule(dueno, movida, slot("12:00", centro.id));
    expect(await appointmentById(dueno, cambiada)).toMatchObject({ branch_name: "Centro", branch_address: "Av. Uno" });
  });

  it("borrar: con citas se desactiva y promueve otra; sin citas se elimina; con una sola se asigna", async () => {
    expect(await (await DELETE(req("DELETE"), at(centro.id))).json()).toEqual({ result: "desactivada" });
    expect(await defaults()).toEqual(["Este"]);
    const unica = await createAppointment(dueno, { patientId: paciente }, slot("14:00"));
    expect((await appointmentById(dueno, unica))!.branch_id).toBe(este.id);
    const nueva = await create({ name: "Oeste" });
    expect(await (await DELETE(req("DELETE"), at(nueva.id))).json()).toEqual({ result: "eliminada" });
    expect((await PATCH(req("PATCH", { is_default: true }), at(centro.id))).status).toBe(400);
    expect((await list()).map((b) => [b.name, b.is_active])).toEqual([["Este", true], ["Centro", false]]);
  });
});

describe("recordatorio manual con sede", () => {
  const base = { clinic: "Consultorio", address: "Av. General", to: "Ana Pérez", about: "", startsAt: new Date("2027-01-05T13:00:00Z") };
  const branch = { name: "Sede Centro", address: "Calle Dos" };
  it.each(["24h", "2h", "nueva_fecha"] as const)("%s incluye la sede solo si la cita la tiene", (kind) => {
    const withBranch = messageText(kind, { ...base, branch });
    expect(withBranch).toContain("*Sede Centro*");
    expect(withBranch).toContain("Calle Dos");
    expect(withBranch).not.toContain("Av. General");
    expect(messageText(kind, base)).not.toContain("📍");
  });
});
