// Gestor de sesiones Baileys: una por clinic_id, con carpeta, socket, estado y reconexión propios.
// Si un consultorio cae, los demás no se enteran. Las credenciales nunca se loguean.
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import QRCode from "qrcode";
import { assertClinicId, sessionDir } from "./clinic-id.js";
import { handleInbound, type Brain } from "./inbound.js";
import { KeyedQueue } from "./keyed-queue.js";
import { isWorkerMessageId, newMessageId } from "./message-id.js";
import type { Sender } from "./dispatcher.js";
import { pollContent, votedOption } from "./polls.js";
import type { SessionState, Store } from "./store.js";

/** Lo mínimo que se usa de un socket de Baileys (permite simularlo en pruebas). */
export type SocketLike = {
  ev: { on(event: string, cb: (data: any) => void): void };
  sendMessage(jid: string, content: { text: string } | ReturnType<typeof pollContent>, options?: { messageId: string }): Promise<{ key?: { id?: string | null } } | undefined>;
  sendPresenceUpdate?(type: string, jid?: string): Promise<void>;
  logout(): Promise<void>;
  end(error?: Error): void;
  user?: { id?: string };
  /** Para hallar el número detrás de un chat «LID». */
  signalRepository?: { lidMapping?: { getPNForLID(lid: string): Promise<string | null> } };
};
/** `paired`: el dispositivo ya quedó vinculado a un número (con QR, Baileys NO marca `creds.registered`). */
export type SocketBundle = { sock: SocketLike; saveCreds: () => Promise<void>; paired: () => boolean };
export type SocketFactory = (clinicId: string, dir: string) => Promise<SocketBundle>;

type Entry = {
  clinicId: string;
  bundle?: SocketBundle;
  qr: string | null;
  connected: boolean;
  wantRunning: boolean;
  attempts: number;
  timer?: ReturnType<typeof setTimeout>;
  generation: number;
  /** Generación que se está abriendo ahora (evita dos sockets para el mismo consultorio). */
  opening?: number;
  hadQr?: boolean;
  connectedAt?: number;
  /** Los mensajes se atienden de uno en uno: lo escrito a mano queda anotado antes de leer la respuesta. */
  inbox: Promise<void>;
  /** Cola de eventos de conexión: se procesan de uno en uno, en orden de llegada. */
  chain: Promise<void>;
};

export type ManagerOptions = {
  store: Store;
  root: string;
  factory: SocketFactory;
  log: (event: string, data: Record<string, string | number | boolean>) => void;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  /** Fase 5.2: Cerebro Haiku (opcional). */
  brain?: Brain;
  /** Fase 5.2: envío inmediato de la respuesta a quien escribió. */
  replies?: { hold(clinicId: string, phone: string): () => void; dispatch(clinicId: string, phone: string): Promise<unknown> };
};

const LOGGED_OUT = 401;
const TIMED_OUT = 408;
const RESTART_REQUIRED = 515;
const FORBIDDEN = 403;
const REPLACED = 440;
const MAX_BACKOFF_MS = 5 * 60_000;
/** Con la espera tope de 5 min son unas 2 horas de cortes; después hay que tocar «Reintentar». */
export const MAX_RECONNECTS = 30;
/** Una conexión que duró menos que esto no reinicia la cuenta de reintentos (evita bucles rápidos). */
const STABLE_MS = 60_000;

export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(MAX_BACKOFF_MS, 2_000 * 2 ** Math.max(0, attempt));
  return Math.floor(base * (0.75 + random() * 0.5));
}

/** `messageTimestamp` de Baileys: segundos, como número o como Long. */
function messageTime(raw: any): Date | undefined {
  const seconds = typeof raw?.toNumber === "function" ? raw.toNumber() : Number(raw);
  return Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : undefined;
}

/** Algo que una persona ve en el chat (no reacciones, borrados ni mensajes de protocolo). */
function isChatContent(body: any): boolean {
  return ["conversation", "extendedTextMessage", "imageMessage", "videoMessage", "audioMessage", "documentMessage",
    "documentWithCaptionMessage", "stickerMessage", "locationMessage", "contactMessage", "viewOnceMessage", "viewOnceMessageV2"]
    .some((k) => !!body?.[k]);
}

/** Código corto de motivo de cierre, sin detalle sensible. */
function closeCode(update: any): number {
  return Number(update?.lastDisconnect?.error?.output?.statusCode ?? 0);
}

/** Carpeta 0700 y archivos 0600, también los que Baileys haya escrito. No sigue enlaces simbólicos. */
export function hardenSessionDir(dir: string): void {
  if (!existsSync(dir)) return;
  chmodSync(dir, 0o700);
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name);
    try {
      if (lstatSync(file).isFile()) chmodSync(file, 0o600);
    } catch { /* el archivo temporal ya se renombró */ }
  }
}

function hasPairedCreds(dir: string): boolean {
  for (const name of ["creds.json", "creds.json.bak"]) {
    try {
      if (JSON.parse(readFileSync(path.join(dir, name), "utf8"))?.me?.id) return true;
    } catch { /* no existe o está a medias */ }
  }
  return false;
}

export class SessionManager implements Sender {
  private entries = new Map<string, Entry>();
  private chats = new KeyedQueue();
  constructor(private readonly o: ManagerOptions) {}

  private entry(clinicId: string): Entry {
    const id = assertClinicId(clinicId);
    let e = this.entries.get(id);
    if (!e) {
      e = { clinicId: id, qr: null, connected: false, wantRunning: false, attempts: 0, generation: 0, chain: Promise.resolve(), inbox: Promise.resolve() };
      this.entries.set(id, e);
    }
    return e;
  }

  isConnected(clinicId: string): boolean {
    return this.entries.get(clinicId)?.connected === true;
  }

  /** Clinic ids con socket creado (para pruebas de aislamiento). */
  activeClinics(): string[] {
    return [...this.entries].filter(([, e]) => e.bundle).map(([id]) => id);
  }

  async start(clinicId: string): Promise<void> {
    const e = this.entry(clinicId);
    await this.o.store.ensureSession(e.clinicId);
    if (e.bundle || e.opening !== undefined) return;
    e.wantRunning = true;
    e.attempts = 0;
    await this.open(e);
  }

  private async open(e: Entry): Promise<void> {
    if (e.timer) { clearTimeout(e.timer); e.timer = undefined; }
    try { e.bundle?.sock.end(); } catch { /* ya cerrado */ }
    e.bundle = undefined;
    e.hadQr = false;
    e.connectedAt = undefined;
    const gen = ++e.generation;
    e.opening = gen;
    try {
      const dir = sessionDir(this.o.root, e.clinicId);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (lstatSync(dir).isSymbolicLink()) throw new Error("session_dir_symlink");
      chmodSync(path.dirname(dir), 0o700);
      hardenSessionDir(dir);
      const bundle = await this.o.factory(e.clinicId, dir);
      if (gen !== e.generation) { try { bundle.sock.end(); } catch { /* ya reemplazado */ } return; }
      e.bundle = bundle;
      bundle.sock.ev.on("creds.update", () => {
        // Un socket viejo no puede escribir sus credenciales en la carpeta de la sesión nueva.
        if (gen !== e.generation) return;
        void bundle.saveCreds().then(() => hardenSessionDir(dir)).catch(() => this.o.log("creds_save_error", { clinic: e.clinicId }));
      });
      bundle.sock.ev.on("connection.update", (u) => {
        e.chain = e.chain
          .then(() => (gen === e.generation ? this.onConnection(e, u) : undefined))
          .catch(() => this.o.log("connection_event_error", { clinic: e.clinicId }));
      });
      bundle.sock.ev.on("messages.update", (u) => { if (gen === e.generation) e.inbox = e.inbox.then(() => this.onUpdates(e, u)).catch(() => this.o.log("poll_vote_error", { clinic: e.clinicId })); });
      bundle.sock.ev.on("messages.upsert", (u) => { if (gen === e.generation) e.inbox = e.inbox.then(() => this.onMessages(e, u)).catch(() => this.o.log("inbound_error", { clinic: e.clinicId })); });
    } catch {
      if (gen !== e.generation) return;
      this.o.log("socket_create_error", { clinic: e.clinicId });
      await this.fail(e, "socket_error");
      this.scheduleReconnect(e);
    } finally {
      if (e.opening === gen) e.opening = undefined;
    }
  }

  private async setState(e: Entry, state: SessionState, extra: Parameters<Store["patchSession"]>[1] = {}) {
    try { await this.o.store.patchSession(e.clinicId, { state, ...extra }); } catch { this.o.log("state_write_error", { clinic: e.clinicId }); }
  }

  private async fail(e: Entry, code: string) {
    e.connected = false;
    await this.setState(e, "error", { last_error: code });
    await this.down(e, code);
  }

  /** Para el aviso del panel: desde cuándo y por qué (código corto). Nunca tras «Desconectar». */
  private async down(e: Entry, reason: string) {
    try { await this.o.store.markDisconnected?.(e.clinicId, reason); } catch { this.o.log("state_write_error", { clinic: e.clinicId }); }
  }

  private async onConnection(e: Entry, u: any): Promise<void> {
    if (typeof u?.qr === "string") {
      e.qr = u.qr;
      e.hadQr = true;
      await this.setState(e, "qr", { last_error: null });
    }
    if (u?.connection === "open") {
      e.connected = true;
      e.connectedAt = Date.now();
      e.qr = null;
      hardenSessionDir(sessionDir(this.o.root, e.clinicId));
      const digits = String(e.bundle?.sock.user?.id ?? "").split(/[:@]/)[0].replace(/\D/g, "");
      await this.setState(e, "connected", { phone: /^\d{8,15}$/.test(digits) ? digits : null, last_connected_at: new Date(), last_error: null, disconnected_at: null, disconnect_reason: null });
      this.o.log("connected", { clinic: e.clinicId });
    } else if (u?.connection === "close") {
      if (e.connectedAt !== undefined && Date.now() - e.connectedAt >= STABLE_MS) e.attempts = 0;
      e.connectedAt = undefined;
      e.connected = false;
      e.qr = null;
      const paired = e.bundle?.paired() === true;
      e.bundle = undefined;
      const code = closeCode(u);
      if (code === LOGGED_OUT) {
        // El teléfono desvinculó el dispositivo: se borran SOLO las credenciales de este consultorio.
        e.wantRunning = false;
        e.generation++;
        try { this.wipe(e.clinicId); } catch { this.o.log("wipe_error", { clinic: e.clinicId }); }
        await this.setState(e, "disconnected", { phone: null, last_error: "sesion_cerrada" });
        await this.down(e, "sesion_cerrada");
        this.o.log("logged_out", { clinic: e.clinicId });
        return;
      }
      if (!e.wantRunning) return;
      if (code === FORBIDDEN || code === REPLACED) {
        // Insistir empeora las cosas (bloqueo del número, o dos equipos peleándose la sesión).
        e.wantRunning = false;
        await this.down(e, code === FORBIDDEN ? "numero_bloqueado" : "sesion_reemplazada"); // antes de apagar la automatización
        await this.setState(e, "error", { last_error: code === FORBIDDEN ? "numero_bloqueado" : "sesion_reemplazada", ...(code === FORBIDDEN ? { enabled: false } : {}) });
        this.o.log("session_stopped", { clinic: e.clinicId, code });
        return;
      }
      if (!paired && e.hadQr && code === TIMED_OUT) {
        // QR sin escanear: no se insiste solo. El administrador pide uno nuevo.
        e.wantRunning = false;
        await this.setState(e, "disconnected", { last_error: "qr_expirado" });
        await this.down(e, "qr_expirado");
        return;
      }
      if (code === RESTART_REQUIRED) { await this.open(e); return; }
      await this.setState(e, "error", { last_error: `cierre_${code || "desconocido"}` });
      await this.down(e, `cierre_${code || "desconocido"}`);
      this.scheduleReconnect(e);
    }
  }

  private scheduleReconnect(e: Entry) {
    if (!e.wantRunning) return;
    if (e.timer) clearTimeout(e.timer);
    if (e.attempts >= MAX_RECONNECTS) {
      e.wantRunning = false;
      this.o.log("reconnect_gave_up", { clinic: e.clinicId, attempts: e.attempts });
      void this.setState(e, "error", { last_error: "sin_reconexion" }).then(() => this.down(e, "sin_reconexion"));
      return;
    }
    const wait = backoffMs(e.attempts++, this.o.random);
    this.o.log("reconnect_scheduled", { clinic: e.clinicId, in_ms: wait, attempt: e.attempts });
    e.timer = setTimeout(() => { e.timer = undefined; void this.open(e); }, wait);
    e.timer.unref?.();
  }

  private async onMessages(e: Entry, upsert: any): Promise<void> {
    // «append» son los mensajes que llegaron mientras el equipo estaba sin luz o internet: una BAJA ahí también cuenta.
    if (upsert?.type !== "notify" && upsert?.type !== "append") return;
    // Primero lo que salió del consultorio: en una tanda atrasada puede venir después de la respuesta del paciente.
    const messages: any[] = Array.isArray(upsert.messages) ? [...upsert.messages] : [];
    messages.sort((a, b) => Number(!!b?.key?.fromMe) - Number(!!a?.key?.fromMe));
    for (const m of messages) {
      try {
        if (!m?.key || typeof m.key.id !== "string") continue;
        const remote: string = m.key.remoteJid ?? "";
        if (/@(g\.us|broadcast|newsletter)$/.test(remote)) continue; // sin grupos, estados ni difusiones
        const mine = !!m.key.fromMe;
        const body = m.message?.ephemeralMessage?.message ?? m.message; // chats con mensajes temporales
        if (mine) {
          // Escrito desde el teléfono o WhatsApp Web del consultorio. Nunca se trata como respuesta del paciente.
          if (isWorkerMessageId(m.key.id) || !isChatContent(body)) continue;
          // «senderPn» aquí sería el número del consultorio: solo cuenta el del chat.
          const phone = await this.chatPhone(e, [remote, m.key.remoteJidAlt], remote);
          if (phone) await this.o.store.registerManual(e.clinicId, m.key.id, phone, messageTime(m.messageTimestamp) ?? new Date());
          continue;
        }
        // Con direccionamiento «LID» el número real viene en el campo alterno o vía lidMapping.
        const phone = await this.chatPhone(e, [remote, m.key.remoteJidAlt, m.key.senderPn], remote);
        if (!phone) {
          this.o.log("inbound_ignored", { clinic: e.clinicId, reason: "no_phone", jidType: remote.split("@")[1] ?? "unknown" });
          continue;
        }
        const text: string = body?.conversation ?? body?.extendedTextMessage?.text ?? "";
        if (!text) continue;
        // Cada chat en su propia cola: la respuesta de la IA a un paciente no hace esperar a los demás.
        const msg = { id: m.key.id as string, phone, text, at: messageTime(m.messageTimestamp) };
        void this.chats.run(`${e.clinicId}:${phone}`, () => this.receive(e.clinicId, msg))
          .catch(() => this.o.log("inbound_error", { clinic: e.clinicId }));
      } catch {
        this.o.log("inbound_error", { clinic: e.clinicId });
      }
    }
  }

  /** Votos de encuesta que Baileys ya descifró. Solo cuentan los del propio paciente. */
  private async onUpdates(e: Entry, updates: any): Promise<void> {
    for (const u of Array.isArray(updates) ? updates : []) {
      try {
        const pollId: unknown = u?.key?.id;
        if (typeof pollId !== "string" || !Array.isArray(u?.update?.pollUpdates)) continue;
        for (const vote of u.update.pollUpdates) {
          const key = vote?.pollUpdateMessageKey;
          if (!key || key.fromMe) continue;
          const option = votedOption(vote);
          if (!option) continue;
          const poll = await this.o.store.findPoll?.(e.clinicId, pollId);
          if (!poll || poll.handled) continue;
          const remote: string = key.remoteJid ?? "";
          const phone = await this.chatPhone(e, [remote, key.remoteJidAlt, key.senderPn], remote);
          if (phone ? phone !== poll.phone : remote !== poll.chatJid) continue;
          const ms = Number(vote.senderTimestampMs);
          const at = Number.isFinite(ms) && ms > 0 ? new Date(ms) : new Date();
          void this.chats.run(`${e.clinicId}:${poll.phone}`, () => this.answering(e.clinicId, poll.phone, async (queued) => {
            if ((await this.o.store.applyPollVote?.(e.clinicId, poll, option, at)) === "handled") queued();
          })).catch(() => this.o.log("poll_vote_error", { clinic: e.clinicId }));
        }
      } catch {
        this.o.log("poll_vote_error", { clinic: e.clinicId });
      }
    }
  }

  private receive(clinicId: string, msg: { id: string; phone: string; text: string; at?: Date }) {
    return this.answering(clinicId, msg.phone, async (onQueued) => {
      await handleInbound(this.o.store, clinicId, msg, { brain: this.o.brain, onQueued });
    });
  }

  /** Aparta el chat del ciclo de recordatorios mientras se decide y envía la respuesta al momento. */
  private async answering(clinicId: string, phone: string, run: (queued: () => void) => Promise<void>) {
    const replies = this.o.replies;
    const release = replies?.hold(clinicId, phone);
    let dispatching = false;
    try {
      await run(() => {
        if (!replies) return;
        dispatching = true;
        // Sin esperar el envío: el siguiente mensaje de este chat puede ir leyéndose.
        void replies.dispatch(clinicId, phone).catch(() => this.o.log("reply_error", { clinic: clinicId })).finally(release);
      });
    } finally {
      if (!dispatching) release?.();
    }
  }

  /** Número del otro lado del chat, solo Venezuela (+58) y Colombia (+57). */
  private async chatPhone(e: Entry, jids: unknown[], lid?: string): Promise<string | null> {
    let jid = jids.find((j): j is string => typeof j === "string" && j.endsWith("@s.whatsapp.net"));
    if (!jid && lid?.endsWith("@lid")) jid = (await e.bundle?.sock.signalRepository?.lidMapping?.getPNForLID(lid)) ?? undefined;
    const phone = jid?.split("@")[0].split(":")[0] ?? "";
    return /^(58|57)\d{10}$/.test(phone) ? phone : null;
  }

  /** QR actual como data URL PNG, o null si no hay (ya conectado, o aún no llega). */
  async qrDataUrl(clinicId: string): Promise<string | null> {
    const qr = this.entries.get(assertClinicId(clinicId))?.qr;
    return qr ? QRCode.toDataURL(qr, { margin: 1, width: 280 }) : null;
  }

  hasQr(clinicId: string): boolean {
    return !!this.entries.get(clinicId)?.qr;
  }

  private wipe(clinicId: string) {
    const dir = sessionDir(this.o.root, clinicId);
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }

  private stopSocket(e: Entry) {
    e.generation++;
    if (e.timer) { clearTimeout(e.timer); e.timer = undefined; }
    try { e.bundle?.sock.end(); } catch { /* ya cerrado */ }
    e.bundle = undefined;
    e.connected = false;
    e.qr = null;
  }

  /** Nuevo QR: reinicia solo la sesión de este consultorio, y solo si no está conectado. */
  async regenerateQr(clinicId: string): Promise<boolean> {
    const e = this.entry(clinicId);
    if (e.connected) return false;
    this.stopSocket(e);
    this.wipe(e.clinicId);
    e.attempts = 0;
    e.opening = undefined;
    e.wantRunning = true;
    await this.o.store.ensureSession(e.clinicId);
    await this.open(e);
    return true;
  }

  /** Desvincula este consultorio: logout, borra credenciales y deja la sesión desconectada. */
  async disconnect(clinicId: string): Promise<void> {
    const e = this.entry(clinicId);
    e.wantRunning = false;
    const bundle = e.bundle;
    e.generation++; // los eventos de cierre que provoque el logout ya no se atienden
    try { await bundle?.sock.logout(); } catch { /* sin conexión: igual se borra */ }
    this.stopSocket(e);
    e.opening = undefined;
    this.wipe(e.clinicId);
    await this.setState(e, "disconnected", { phone: null, last_error: null, disconnected_at: null, disconnect_reason: null });
  }

  /** Reanuda al arrancar el worker las sesiones que ya tienen credenciales (sin QR nuevo). */
  async resumeIfPaired(clinicId: string): Promise<void> {
    const dir = sessionDir(this.o.root, clinicId);
    if (hasPairedCreds(dir)) await this.start(clinicId);
  }

  async sendText(clinicId: string, phone: string, text: string, options?: { composingMs: number }): Promise<{ id: string | null }> {
    const e = this.entries.get(assertClinicId(clinicId));
    if (!e?.connected || !e.bundle) throw new Error("not_connected");
    if (!/^(58|57)\d{10}$/.test(phone)) throw new Error("invalid_phone");
    const jid = `${phone}@s.whatsapp.net`;
    const sleep = this.o.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
    try { await e.bundle.sock.sendPresenceUpdate?.("composing", jid); } catch { /* opcional */ }
    await sleep(options?.composingMs ?? 2_000 + Math.floor((this.o.random ?? Math.random)() * 3_000));
    const res = await e.bundle.sock.sendMessage(jid, { text }, { messageId: newMessageId() });
    return { id: res?.key?.id ?? null };
  }

  async sendPoll(clinicId: string, phone: string, secret: Uint8Array): Promise<{ id: string | null; chatJid: string }> {
    const e = this.entries.get(assertClinicId(clinicId));
    if (!e?.connected || !e.bundle) throw new Error("not_connected");
    if (!/^(58|57)\d{10}$/.test(phone)) throw new Error("invalid_phone");
    const chatJid = `${phone}@s.whatsapp.net`;
    const res = await e.bundle.sock.sendMessage(chatJid, pollContent(secret), { messageId: newMessageId() });
    return { id: res?.key?.id ?? null, chatJid };
  }

  async shutdown(): Promise<void> {
    for (const e of this.entries.values()) { e.wantRunning = false; this.stopSocket(e); }
  }
}
