#!/usr/bin/env node
/**
 * wa-sim: simulador local del webhook de WhatsApp Cloud API. Sin dependencias (Node >= 20).
 * NO llama a Meta: solo envía peticiones HTTP al webhook indicado con un secreto de PRUEBA.
 *
 * Uso:
 *   node scripts/wa-sim.mjs <escenario> --url http://host:puerto/api/whatsapp/webhook --secret <secreto>
 *     [--verify-token <t>] [--phone 58414XXXXXXX] [--outbound <id>] [--wamid <id>]
 *
 * Escenarios:
 *   verify           GET con hub.mode=subscribe; 200 y challenge si el token es correcto.
 *   bad-signature    POST con firma incorrecta; espera 401.
 *   no-signature     POST sin cabecera X-Hub-Signature-256; espera 401.
 *   confirm|camino|cancel|reprog|no|stop|alta
 *                    POST de botón (type 'button') con payload o:<outbound>:<accion>; espera 200.
 *   text-si          POST de texto libre 'Sí'; espera 200.
 *   status-failed    statuses[] con status failed y error 131026 para --wamid; espera 200.
 *   status-delivered statuses[] con status delivered para --wamid; espera 200.
 *   duplicate        Envía dos veces el mismo mensaje (mismo id); espera 200 en ambos.
 *
 * Ejemplos:
 *   node scripts/wa-sim.mjs verify --url http://127.0.0.1:3055/api/whatsapp/webhook --secret secreto-de-prueba --verify-token token-de-prueba
 *   node scripts/wa-sim.mjs confirm --url http://127.0.0.1:3055/api/whatsapp/webhook --secret secreto-de-prueba --outbound out-0000001
 *   node scripts/wa-sim.mjs status-failed --url http://127.0.0.1:3055/api/whatsapp/webhook --secret secreto-de-prueba --wamid wamid.SIM1
 *
 * Códigos de salida: 0 si todo es lo esperado, 1 si no, 2 por uso incorrecto.
 * El secreto y el teléfono completo nunca se imprimen (el teléfono aparece solo con los 4 últimos dígitos).
 */
import { createHmac, randomBytes } from "node:crypto";

const SCENARIOS = new Set([
  "verify", "bad-signature", "no-signature", "confirm", "camino", "cancel", "reprog", "no", "stop", "alta",
  "text-si", "status-failed", "status-delivered", "duplicate",
]);
const BUTTON_SCENARIOS = new Set(["confirm", "camino", "cancel", "reprog", "no", "stop", "alta"]);

function usage(msg) {
  if (msg) console.error(`error: ${msg}`);
  console.error("uso: node scripts/wa-sim.mjs <escenario> --url <url> --secret <secreto> [--verify-token <t>] [--phone 58...] [--outbound <id>] [--wamid <id>]");
  process.exit(2);
}

function parseArgs(argv) {
  const [scenario, ...rest] = argv;
  if (!scenario || !SCENARIOS.has(scenario)) usage(`escenario no válido: ${scenario ?? "(vacío)"}`);
  const opts = {};
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i];
    const val = rest[i + 1];
    if (!key?.startsWith("--") || val === undefined || val.startsWith("--")) usage(`argumento mal formado cerca de ${key ?? "(fin)"}`);
    opts[key.slice(2)] = val;
  }
  if (!opts.url) usage("falta --url");
  if (!opts.secret && scenario !== "verify") usage("falta --secret");
  if (scenario === "verify" && !opts["verify-token"]) usage("falta --verify-token");
  const phone = opts.phone ?? "584120000001";
  if (!/^\d{8,15}$/.test(phone)) usage("--phone debe tener entre 8 y 15 dígitos");
  const outbound = opts.outbound ?? "sim-outbound-0001";
  if (!/^[A-Za-z0-9-]{8,64}$/.test(outbound)) usage("--outbound inválido (A-Za-z0-9- de 8 a 64)");
  const wamid = opts.wamid ?? "wamid.SIM0000001";
  return { scenario, url: opts.url, secret: opts.secret, verifyToken: opts["verify-token"], phone, outbound, wamid };
}

const mask = (phone) => `***${phone.slice(-4)}`;
const short = (s) => s.replace(/\s+/g, " ").slice(0, 80);
const sign = (secret, raw) => "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");

function envelope(value) {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "000000000000001", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: "0000000000", phone_number_id: "000000000000002" }, ...value } }] }],
  });
}

function messageBody(opts, msg) {
  return envelope({
    contacts: [{ profile: { name: "Paciente de prueba" }, wa_id: opts.phone }],
    messages: [{ from: opts.phone, id: msg.id, timestamp: String(Math.floor(Date.now() / 1000)), ...msg.fields }],
  });
}

function buildBody(opts, id = `wamid.SIM${randomBytes(6).toString("hex")}`) {
  const s = opts.scenario;
  if (BUTTON_SCENARIOS.has(s)) {
    return messageBody(opts, { id, fields: { type: "button", button: { payload: `o:${opts.outbound}:${s}`, text: "Botón de prueba" } } });
  }
  if (s === "text-si") {
    return messageBody(opts, { id, fields: { type: "text", text: { body: "Sí" } } });
  }
  if (s === "status-failed" || s === "status-delivered") {
    const status = s === "status-failed" ? "failed" : "delivered";
    const st = { id: opts.wamid, status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: opts.phone };
    if (status === "failed") st.errors = [{ code: 131026, title: "Message undeliverable" }];
    return envelope({ statuses: [st] });
  }
  throw new Error(`sin cuerpo para ${s}`);
}

async function postOnce(url, raw, signature) {
  const headers = { "content-type": "application/json" };
  if (signature !== null) headers["x-hub-signature-256"] = signature;
  const res = await fetch(url, { method: "POST", headers, body: raw });
  return { status: res.status, text: await res.text() };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { scenario, url, secret } = opts;
  let ok = true;
  const report = (label, status, text, expected) => {
    const pass = status === expected;
    if (!pass) ok = false;
    console.log(`${label} HTTP ${status} (esperado ${expected}) ${pass ? "OK" : "FALLO"} cuerpo="${short(text)}" phone=${mask(opts.phone)}`);
    return status;
  };

  if (scenario === "verify") {
    const challenge = `sim-${randomBytes(4).toString("hex")}`;
    const u = new URL(url);
    u.searchParams.set("hub.mode", "subscribe");
    u.searchParams.set("hub.verify_token", opts.verifyToken);
    u.searchParams.set("hub.challenge", challenge);
    const res = await fetch(u, { method: "GET" });
    const text = await res.text();
    const devuelve = res.status === 200 && text === challenge;
    console.log(`verify HTTP ${res.status} challenge ${devuelve ? "devuelto OK" : "NO devuelto"} cuerpo="${short(text)}"`);
    process.exit(devuelve ? 0 : 1);
  }

  if (scenario === "bad-signature") {
    const raw = buildBody({ ...opts, scenario: "confirm" });
    const wrong = sign(`${secret}-incorrecto`, raw);
    const r = await postOnce(url, raw, wrong);
    report("bad-signature", r.status, r.text, 401);
  } else if (scenario === "no-signature") {
    const raw = buildBody({ ...opts, scenario: "confirm" });
    const r = await postOnce(url, raw, null);
    report("no-signature", r.status, r.text, 401);
  } else if (scenario === "duplicate") {
    const id = `wamid.DUP${randomBytes(6).toString("hex")}`;
    const raw = buildBody({ ...opts, scenario: "confirm" }, id);
    const sig = sign(secret, raw);
    const a = await postOnce(url, raw, sig);
    report("duplicate#1", a.status, a.text, 200);
    const b = await postOnce(url, raw, sig);
    report("duplicate#2", b.status, b.text, 200);
    console.log(`duplicate: códigos ${a.status} y ${b.status}; la acción no debe repetirse (verificar en BD/logs)`);
  } else {
    const raw = buildBody(opts);
    const r = await postOnce(url, raw, sign(secret, raw));
    report(scenario, r.status, r.text, 200);
  }

  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error(`error de ejecución: ${e?.message ?? e}`);
  process.exit(1);
});
