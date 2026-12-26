/** Segunda auditoría: cobro, horario, sede, presupuestos aceptados, reportes, lista de espera y botón de ayuda. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import { appointmentById, changeStatus, createAppointment, reschedule } from "@/lib/appointments";
import { createBranch, updateBranch } from "@/lib/branches";
import { transiciones } from "@/lib/budget-totals";
import { addItem, addStage, assignItem, createBudget, getBudget, removeItem, updateStage } from "@/lib/budgets";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { addDoctor, medicoDelCobro, setDoctorActive } from "@/lib/doctors";
import { createPatient } from "@/lib/patients";
import { type Cobrado, porCategoria, porMedico, porTratamiento, type Gasto } from "@/lib/reportes";
import { saveHours } from "@/lib/schedule";
import { addDays, caracasInstant, dateKey } from "@/lib/time";

let dueno: User;
let ana = "", med = "", gemelo = "";
const dia = addDays(dateKey(), 10);

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  const clave = "clave-de-prueba-1";
  await setupClinic("Consultorio Auditoría", "", { fullName: "Dra Prueba", username: "dra", password: clave });
  dueno = (await userBySession(await login("dra", clave)))!;
  ana = await createPatient(dueno, { full_name: "Paciente Inventado" });
  med = (await addDoctor(dueno, { name: "Luis Gemelo", specialty: "Endodoncia", access: "asistencial" })).id;
  gemelo = (await addDoctor(dueno, { name: "Luis Gemelo", specialty: "Ortodoncia", access: "asistencial" })).id;
}, 60_000);
afterAll(closeDb);

describe("caja: a quién se atribuye el cobro", () => {
  const como = (role: User["role"], doctorId: string | null): User => ({ ...dueno, role, doctorId });
  it("sin cita: el titular; solo un Asistencial odontólogo se propone a sí mismo", async () => {
    expect(await medicoDelCobro(como("admin", med), ana)).toBeNull();
    expect(await medicoDelCobro(como("odontologo", null), ana)).toBeNull();
    expect(await medicoDelCobro(como("asistencial", med), ana)).toBe(med);
    const apoyo = (await addDoctor(dueno, { name: "Rosa Apoyo", specialty: "Otra", other: "Asistente dental", access: "asistencial" })).id;
    expect(await medicoDelCobro(como("asistencial", apoyo), ana)).toBeNull();
  });
  it("con citas: manda la última que ya empezó, también si es del titular", async () => {
    const id = await createPatient(dueno, { full_name: "Paciente Con Citas" });
    const at = (t: string) => caracasInstant(dateKey(), t)!;
    for (const [t, doctor, n] of [["09:00", med, "a"], ["11:00", null, "b"], ["23:00", gemelo, "c"]] as const) {
      await sql("insert into appointments (id, clinic_id, patient_id, starts_at, ends_at, created_by, doctor_id) values ($1,$2,$3,$4,$5,$6,$7)",
        [`cita_${n}`, dueno.clinicId, id, at(t).toISOString(), new Date(at(t).getTime() + 1_800_000).toISOString(), dueno.id, doctor]);
    }
    expect(await medicoDelCobro(como("admin", med), id, at("08:00"))).toBe(med);
    expect(await medicoDelCobro(como("admin", med), id, at("09:10"))).toBe(med);
    expect(await medicoDelCobro(como("admin", med), id, at("12:00"))).toBeNull();
  });
});

it("horario: un descanso fuera de la jornada no se guarda", () => {
  const base = { days: [1], from: "08:00", to: "17:00" };
  for (const [breakFrom, breakTo] of [["18:00", "19:00"], ["06:00", "07:00"], ["16:00", "18:00"]]) {
    expect(() => saveHours(dueno, { ...base, breakFrom, breakTo })).toThrow("dentro del horario");
  }
});

it("sede desactivada: al reprogramar pasa a la principal activa; y el hueco queda marcado para la lista de espera", async () => {
  const centro = await createBranch(dueno, { name: "Centro" });
  const norte = await createBranch(dueno, { name: "Norte" });
  await sql("insert into wa_sessions (clinic_id, state, enabled) values ($1,'connected',true)", [dueno.clinicId]);
  const slot = (time: string, branchId?: string) => ({ date: dia, time, minutes: 30, reason: "Control", branchId, otraEseDia: dia });
  const pending = async (id: string) => (await sql<{ waitlist_pending: boolean }>("select waitlist_pending from appointments where id=$1", [id]))[0].waitlist_pending;

  const uno = await createAppointment(dueno, { patientId: ana }, slot("09:00", norte.id));
  const dos = await createAppointment(dueno, { patientId: ana }, slot("10:00", norte.id));
  await updateBranch(dueno, norte.id, { is_active: false });
  // Sin preguntar la sede y mandando la desactivada (formulario viejo): en ambos casos pasa a la activa.
  const movida = await reschedule(dueno, uno, slot("11:00"));
  expect((await appointmentById(dueno, movida))!.branch_id).toBe(centro.id);
  expect((await appointmentById(dueno, await reschedule(dueno, dos, slot("12:00", norte.id))))!.branch_id).toBe(centro.id);
  expect(await pending(uno)).toBe(true);
  // Misma hora: no se libera nada.
  await reschedule(dueno, movida, slot("11:00"));
  expect(await pending(movida)).toBe(false);
  await expect(createAppointment(dueno, { patientId: ana }, slot("15:00", norte.id))).rejects.toThrow("no está disponible");
  const cancelada = await createAppointment(dueno, { patientId: ana }, slot("16:00"));
  await changeStatus(dueno, cancelada, "Cancelada");
  expect(await pending(cancelada)).toBe(true);
});

describe("presupuestos: lo aceptado no se cambia", () => {
  it("bloquea agregar, quitar, mover y renombrar; los estados solo avanzan", async () => {
    const id = await createBudget(dueno, ana, "Plan");
    const aceptada = await addStage(dueno, id, "Uno");
    const libre = await addStage(dueno, id, "Dos");
    const dentro = await addItem(dueno, id, { name: "Corona", usd: "100", stageId: aceptada });
    const fuera = await addItem(dueno, id, { name: "Resina", usd: "20", stageId: libre });
    await updateStage(dueno, id, aceptada, { status: "aceptada" });
    const intentos = () => [
      addItem(dueno, id, { name: "Extra", usd: "5", stageId: aceptada }), removeItem(dueno, id, dentro),
      assignItem(dueno, id, dentro, libre), assignItem(dueno, id, fuera, aceptada), updateStage(dueno, id, aceptada, { name: "Otra" }),
    ];
    for (const intento of intentos()) await expect(intento).rejects.toThrow("ya aceptó");
    await expect(updateStage(dueno, id, aceptada, { status: "pendiente" })).rejects.toThrow("no se permite");
    await updateStage(dueno, id, aceptada, { status: "cancelada" });
    for (const intento of intentos()) await expect(intento).rejects.toThrow("ya aceptó");
    await expect(updateStage(dueno, id, aceptada, { status: "pendiente" })).rejects.toThrow("no se permite");
    const stage = (await getBudget(dueno, id))!.stages.find((s) => s.id === aceptada)!;
    expect(stage.accepted_at).not.toBeNull();
    expect(transiciones(stage)).toEqual(["cancelada", "aceptada"]);
    await removeItem(dueno, id, fuera);
    const rastro = await sql<{ detail: string }>("select detail from audit_log where entity_id=$1 and action in ('etapa_estado','presupuesto_item_detalle') order by seq", [id]);
    expect(rastro.map((r) => r.detail)).toEqual(["Uno: pendiente → aceptada", "Uno: aceptada → cancelada", "Quitado: Resina · 2000 centavos USD"]);
  });
  it("la migración 041 se puede repetir", async () => {
    const migration = readFileSync("migrations/041_presupuestos_etapa_aceptada.sql", "utf8");
    for (const s of migration.replace(/--.*$/gm, "").split(";").map((x) => x.trim()).filter(Boolean)) await sql(s);
  });
});

describe("reportes", () => {
  const pago = (id: string, cents: number, doctor: string | null, precios: number[]) => ({
    id, usd_cents: cents,
    cargo: { id: "c", doctor_id: doctor, patient_id: "p", total_usd_cents: precios.reduce((a, b) => a + b, 0), items: precios.map((usd_cents, i) => ({ name: `T${i + 1}`, usd_cents })) },
  }) as unknown as Cobrado;

  it("un cobro saldado en abonos deja cada tratamiento en su precio exacto, sin negativos", () => {
    const precios = [2500, 2500, 2500, 2500];
    expect(porTratamiento([3333, 3333, 3334].map((c, i) => pago(`p${i}`, c, null, precios))).map((g) => g.usd)).toEqual([2500, 2500, 2500, 2500]);
    const minimos = porTratamiento([pago("m", 1, null, [1, 1, 1])]);
    expect(minimos.flatMap((g) => g.items).every((x) => x.valor >= 0)).toBe(true);
    expect(minimos.reduce((t, g) => t + g.usd, 0)).toBe(1);
  });
  it("las categorías suman el neto aunque una quede a favor", () => {
    const gastos = [{ category: "Insumos", usd: -500 }, { category: "Alquiler", usd: 3000 }] as unknown as Gasto[];
    expect(porCategoria(gastos).reduce((t, g) => t + g.usd, 0)).toBe(2500);
  });
  it("separa homónimos por id y conserva el desglose cuando queda un solo activo", async () => {
    const pagos = [pago("a", 100, med, [100]), pago("b", 200, gemelo, [200])];
    await setDoctorActive(dueno, med, false);
    for (const m of await sql<{ id: string }>("select id from doctors where active")) await setDoctorActive(dueno, m.id, false);
    expect((await porMedico(dueno, pagos)).map((g) => [g.clave, g.nombre, g.usd])).toEqual([
      [gemelo, "Luis Gemelo (Ortodoncia)", 200], [med, "Luis Gemelo (Endodoncia)", 100],
    ]);
    expect(await porMedico(dueno, [pago("c", 1, null, [1])])).toEqual([]);
  });
});

it("celular: con el odontograma en pantalla el botón de ayuda no flota", () => {
  expect(readFileSync("src/app/globals.css", "utf8")).toMatch(/body:has\(\.page \.arch\) \.shell > \.support-fab \{ position: static/);
});
