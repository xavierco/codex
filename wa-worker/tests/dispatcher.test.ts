import { beforeEach, describe, expect, it } from "vitest";
import { type Deps, resetFailures, runCycle } from "../src/dispatcher.js";
import { FakeSender, FakeStore, baseSession } from "./fakes.js";

const IN_WINDOW = new Date("2026-03-10T15:00:00Z");  // 11:00 VE
const BEFORE = new Date("2026-03-10T11:00:00Z");     // 07:00 VE
const AFTER = new Date("2026-03-11T00:30:00Z");      // 20:30 VE

let store: FakeStore; let sender: FakeSender; let sleeps: number[]; let at: Date;
const deps = (): Deps => ({ store, sender, now: () => at, sleep: async (ms) => { sleeps.push(ms); }, random: () => 0.5, log: () => {} });

beforeEach(() => {
  store = new FakeStore(); sender = new FakeSender(); sleeps = []; at = IN_WINDOW; store.now = IN_WINDOW; resetFailures();
});
const setup = (clinic: string, jobs: number, o = {}) => {
  store.sessions.set(clinic, baseSession(clinic, o));
  sender.connected.add(clinic);
  for (let i = 0; i < jobs; i++) store.addJob(clinic, `${clinic}-j${i}`, { to_phone: `5841412345${String(i).padStart(2, "0")}` });
};

describe("dry-run", () => {
  it("es el valor por defecto de la sesión y NO transmite nada", async () => {
    setup("A", 3);
    const r = await runCycle("A", deps());
    expect(r.simulated).toBe(3); expect(r.sent).toBe(0);
    expect(sender.sent).toHaveLength(0);
    expect(store.dispatch.every((d) => d.mode === "dry_run")).toBe(true);
  });
  it("un dry_run nulo/indefinido se trata como dry-run (falla cerrado)", async () => {
    setup("A", 1, { dry_run: undefined });
    await runCycle("A", deps());
    expect(sender.sent).toHaveLength(0);
  });
  it("solo con dry_run=false se transmite", async () => {
    setup("A", 2, { dry_run: false });
    const r = await runCycle("A", deps());
    expect(r.sent).toBe(2); expect(sender.sent).toHaveLength(2);
    expect(sender.sent[0].text).toContain("BAJA");
  });
  it("en vivo exige sesión conectada", async () => {
    setup("A", 1, { dry_run: false }); sender.connected.clear();
    expect((await runCycle("A", deps())).status).toBe("not_connected");
    expect(sender.sent).toHaveLength(0);
  });
});

describe("pausas humanas", () => {
  it("entre envíos duerme 8–20 s (y no antes del primero)", async () => {
    setup("A", 4);
    await runCycle("A", deps());
    expect(sleeps).toHaveLength(3);
    for (const s of sleeps) { expect(s).toBeGreaterThanOrEqual(8_000); expect(s).toBeLessThanOrEqual(20_000); }
  });
});

describe("topes por hora y por día", () => {
  it("tope por hora", async () => {
    setup("A", 10, { max_per_hour: 3 });
    const r = await runCycle("A", deps());
    expect(r.simulated).toBe(3);
    expect((await runCycle("A", deps())).status).toBe("cap_reached");
    expect(store.jobs.filter((j) => j.status === "queued")).toHaveLength(7);
  });
  it("tope por día aunque pase la hora", async () => {
    setup("A", 10, { max_per_hour: 50, max_per_day: 4 });
    await runCycle("A", deps());
    at = new Date(IN_WINDOW.getTime() + 2 * 3_600_000); store.now = at;
    expect((await runCycle("A", deps())).status).toBe("cap_reached");
    expect(store.dispatch).toHaveLength(4);
  });
  it("al día siguiente (Caracas) se reinicia", async () => {
    setup("A", 10, { max_per_hour: 50, max_per_day: 4 });
    await runCycle("A", deps());
    at = new Date(IN_WINDOW.getTime() + 24 * 3_600_000); store.now = at;
    expect((await runCycle("A", deps())).simulated).toBe(4);
  });
});

describe("ventana horaria Venezuela UTC-4", () => {
  it.each([["antes", BEFORE], ["después", AFTER]])("fuera de ventana (%s) no envía", async (_n, when) => {
    setup("A", 2); at = when;
    const r = await runCycle("A", deps());
    expect(r.status).toBe("outside_window"); expect(store.dispatch).toHaveLength(0);
  });
  it("respeta ventana configurada del consultorio", async () => {
    setup("A", 1, { window_start_hour: 12, window_end_hour: 14 }); // 11:00 VE: fuera
    expect((await runCycle("A", deps())).status).toBe("outside_window");
  });
});

describe("consentimiento y BAJA", () => {
  it("no envía a quien retiró el consentimiento", async () => {
    setup("A", 2); store.jobs[0].optIn = false;
    const r = await runCycle("A", deps());
    expect(r.simulated).toBe(1);
  });
  it("no envía a números dados de baja", async () => {
    setup("A", 2, { dry_run: false }); store.optouts.add(store.jobs[0].to_phone);
    await runCycle("A", deps());
    expect(sender.sent.map((s) => s.phone)).not.toContain(store.jobs[0].to_phone);
  });
  it("revalida tras la pausa: una BAJA llegada durante la espera cancela ese envío", async () => {
    setup("A", 2, { dry_run: false });
    const d = deps(); const victim = store.jobs[1].to_phone;
    d.sleep = async () => { store.optouts.add(victim); };
    await runCycle("A", d);
    expect(sender.sent.map((s) => s.phone)).toEqual([store.jobs[0].to_phone]);
    expect(store.jobs[1].status).not.toBe("sent");
  });
});

describe("aislamiento por consultorio", () => {
  it("cada consultorio solo despacha su cola y con sus propios topes", async () => {
    setup("A", 5, { dry_run: false, max_per_hour: 2 }); setup("B", 5, { dry_run: false, max_per_hour: 4 });
    await runCycle("A", deps()); await runCycle("B", deps());
    expect(sender.sent.filter((s) => s.clinic === "A")).toHaveLength(2);
    expect(sender.sent.filter((s) => s.clinic === "B")).toHaveLength(4);
    expect(store.jobs.filter((j) => j.clinic_id === "A" && j.status === "sent")).toHaveLength(2);
  });
  it("el mismo teléfono en dos consultorios no se cruza", async () => {
    setup("A", 0, { dry_run: false }); setup("B", 0, { dry_run: false });
    store.addJob("A", "a1", { name: "Ana", clinic_name: "Clínica A" }); store.addJob("B", "b1", { name: "Ana", clinic_name: "Clínica B" });
    await runCycle("A", deps());
    expect(sender.sent).toHaveLength(1); expect(sender.sent[0].text).toContain("Clínica A");
    expect(store.jobs.find((j) => j.id === "b1")!.status).toBe("queued");
  });
  it("si un consultorio no está habilitado, los demás siguen", async () => {
    setup("A", 2, { enabled: false }); setup("B", 2);
    expect((await runCycle("A", deps())).status).toBe("disabled");
    expect((await runCycle("B", deps())).simulated).toBe(2);
  });
  it("un almacén que entregue una fila ajena es bloqueado", async () => {
    setup("A", 0); store.addJob("B", "intruso");
    store.claimNext = async () => store.jobs[0].status === "queued" ? (store.jobs[0].status = "sending", store.jobs[0]) : null;
    const r = await runCycle("A", deps());
    expect(r.simulated + r.sent).toBe(0); expect(store.jobs[0].status).toBe("queued");
  });
  it("fallos repetidos pausan SOLO a ese consultorio", async () => {
    setup("A", 5, { dry_run: false }); setup("B", 2, { dry_run: false });
    sender.failWith = "boom";
    for (let i = 0; i < 3; i++) await runCycle("A", deps());
    expect(store.sessions.get("A")!.state).toBe("paused"); expect(store.sessions.get("A")!.enabled).toBe(false);
    sender.failWith = undefined;
    expect((await runCycle("B", deps())).sent).toBe(2);
    expect(store.sessions.get("B")!.state).toBe("connected");
  });
});
