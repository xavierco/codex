/**
 * Dos pacientes toman el mismo horario a la vez, contra un PostgreSQL real (PGlite tiene una sola conexión y no puede
 * probar candados). Se levanta un clúster temporal solo por socket; sin binarios de PostgreSQL la prueba se omite.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Deps, resetFailures, runCycle } from "../src/dispatcher.js";
import { handleInbound } from "../src/inbound.js";
import { PgStore } from "../src/store.js";
import { FakeSender } from "./fakes.js";

const root = "/usr/lib/postgresql";
const bin = process.env.PG_BIN ?? (existsSync(root) ? readdirSync(root).sort((a, b) => Number(b) - Number(a)).map((v) => join(root, v, "bin"))[0] : undefined);
const available = !!bin && existsSync(join(bin, "initdb")) && process.getuid?.() !== 0;

const ANA = "584140000001", LUIS = "584140000002";

describe.skipIf(!available)("reservas concurrentes del mismo horario (PostgreSQL real)", () => {
  let dir = "";
  let pool: pg.Pool;
  let store: PgStore;
  let sender: FakeSender;
  let n = 0;
  const sql = async <T = Record<string, any>>(text: string, params: unknown[] = []) => (await pool.query(text, params)).rows as T[];

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "pg-"));
    const data = join(dir, "data");
    execFileSync(join(bin!, "initdb"), ["-D", data, "-U", "test", "-A", "trust", "-E", "UTF8", "--no-sync"], { stdio: "ignore" });
    execFileSync(join(bin!, "pg_ctl"), ["-D", data, "-w", "-l", join(dir, "log"), "-o", `-k ${dir} -c listen_addresses='' -c fsync=off`, "start"], { stdio: "ignore" });
    pool = new pg.Pool({ host: dir, user: "test", database: "postgres", max: 8 });
    const migrations = new URL("../../migrations/", import.meta.url);
    for (const name of readdirSync(migrations).filter((f) => f.endsWith(".sql")).sort()) await pool.query(readFileSync(new URL(name, migrations), "utf8"));
    await sql("insert into clinics (id, name) values ('c1','Consultorio Prueba')");
    await sql("insert into users (id, clinic_id, username, full_name, password_hash, role) values ('u1','c1','u1','Dra A','x','odontologo')");
    await sql("insert into wa_sessions (clinic_id, state, enabled, dry_run, window_start_hour, window_end_hour, max_per_hour, max_per_day) values ('c1','connected',true,false,0,24,200,1000)");
    store = new PgStore(pool);
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    if (dir) {
      try { execFileSync(join(bin!, "pg_ctl"), ["-D", join(dir, "data"), "-m", "immediate", "stop"], { stdio: "ignore" }); } catch { /* no llegó a arrancar */ }
      rmSync(dir, { recursive: true, force: true });
    }
  });

  beforeEach(async () => {
    for (const t of ["wa_dispatch_log", "wa_outbound", "wa_inbound", "wa_booking_sessions", "wa_waitlist", "appointments", "patients"]) await sql(`delete from ${t}`);
    for (const [id, name, phone, doc] of [["pa", "Ana Prueba", ANA, "10000001"], ["pl", "Luis Prueba", LUIS, "10000002"]]) {
      await sql("insert into patients (id, clinic_id, full_name, id_type, id_number, phone, whatsapp_opt_in, created_by) values ($1,'c1',$2,'V',$3,$4,true,'u1')", [id, name, doc, `+${phone}`]);
    }
    sender = new FakeSender();
    resetFailures();
  });

  const say = (phone: string, text: string) => handleInbound(store, "c1", { id: `m${++n}`, phone, text, at: new Date() });
  async function flush() {
    const from = sender.sent.length;
    sender.connected.add("c1");
    const deps: Deps = { store, sender, now: () => new Date(), sleep: async () => {}, random: () => 0.5, log: () => {} };
    for (let i = 0; i < 4; i++) await runCycle("c1", deps);
    return sender.sent.slice(from);
  }
  const slotsOf = async (phone: string) =>
    (await sql<{ slots: { idx: number; starts_at: string; ends_at: string }[] }>("select slots from wa_booking_sessions where phone=$1 and step='choose_slot'", [phone]))[0].slots;

  /** Retiene el candado de la agenda hasta que TODAS las respuestas estén esperándolo: así compiten de verdad. */
  async function race(...messages: [string, string][]) {
    const gate = await pool.connect();
    let running: Promise<unknown>;
    try {
      await gate.query("begin");
      await gate.query("select pg_advisory_xact_lock(hashtext('c1'))");
      running = Promise.all(messages.map(([phone, text]) => say(phone, text)));
      let waiting = 0;
      for (let i = 0; i < 200 && waiting < messages.length; i++) {
        await sleep(25);
        waiting = (await sql<{ n: number }>("select count(*)::int as n from pg_locks where locktype='advisory' and not granted"))[0].n;
      }
      expect(waiting).toBe(messages.length);
    } finally {
      await gate.query("commit");
      gate.release();
    }
    await running;
  }

  it("dos pacientes eligen el mismo horario: solo una cita; al otro se le ofrecen horarios nuevos", async () => {
    await say(ANA, "necesito una cita");
    await say(LUIS, "necesito una cita");
    await flush();
    const slot = (await slotsOf(ANA))[0];
    expect((await slotsOf(LUIS))[0].starts_at).toBe(slot.starts_at);

    await race([ANA, "1"], [LUIS, "1"]);

    const booked = await sql<{ patient_id: string }>("select patient_id from appointments");
    expect(booked).toHaveLength(1);
    const loser = booked[0].patient_id === "pa" ? LUIS : ANA;
    const out = await flush();
    expect(out.find((m) => m.phone === loser)!.text).toContain("ese horario acaba de ocuparse");
    const fresh = await slotsOf(loser);
    expect(fresh.length).toBeGreaterThan(0);
    for (const s of fresh) expect(Date.parse(s.starts_at) >= Date.parse(slot.ends_at) || Date.parse(s.ends_at) <= Date.parse(slot.starts_at)).toBe(true);
  }, 30_000);

  it("SI de la lista de espera a la vez que otro elige ese horario: solo una cita", async () => {
    await say(LUIS, "necesito una cita");
    await flush();
    const slot = (await slotsOf(LUIS))[0];
    await sql(
      `insert into wa_waitlist (id, clinic_id, patient_id, phone, desired_date, status, simulated, offered_starts_at, offered_ends_at, offer_expires_at)
       values ('w1','c1','pa',$1,($2::timestamptz at time zone 'America/Caracas')::date,'offered',false,$2,$3,now() + interval '45 minutes')`,
      [ANA, slot.starts_at, slot.ends_at],
    );
    await sql(
      `insert into wa_outbound (id, clinic_id, patient_id, kind, to_phone, appt_starts_at, template, transport, status, sent_at, payload)
       values ('o1','c1','pa','waitlist_offer',$1,$2,'wa_web_waitlist_offer','baileys','sent',now(),'{"waitlistId":"w1"}')`,
      [ANA, slot.starts_at],
    );

    await race([ANA, "si"], [LUIS, "1"]);

    const booked = await sql<{ patient_id: string }>("select patient_id from appointments");
    expect(booked).toHaveLength(1);
    const loser = booked[0].patient_id === "pa" ? LUIS : ANA;
    expect((await flush()).find((m) => m.phone === loser)!.text).toMatch(/acaba de ocuparse|ya no está disponible/);
    expect((await slotsOf(loser)).length).toBeGreaterThan(0);
  }, 30_000);
});
