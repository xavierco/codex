// Acceso a datos del worker. Todo va filtrado por clinic_id. La interfaz permite probar sin base real.
import { randomUUID } from "node:crypto";
import { MANUAL_MS } from "./limits.js";
import pg from "pg";
import { fullName, maskDocument } from "./mask.js";
import { listActiveBranches } from "./branches.js";
import type { Choice } from "./choice.js";
import type { Gestion } from "./gestion.js";
import { handleGestion } from "./gestion-flow.js";
import type { BranchLine, GestionPayload, OfferVars, ReminderKind } from "./messages.js";
import { answerOffer, closeOffers, requeue, sharedPhone, startOffer, type Ctx, type OfferRow, type Q } from "./reschedule.js";
import { courtesyDecision, type ReplyDetail } from "./parser.js";
import { isWorkerMessageId } from "./message-id.js";
import { BOOKING_KINDS, isBookingKind, type BookingKind, type BookingPayload, type BookingVars } from "./booking-messages.js";
import { NO_BOOKING, type BookingReply } from "./booking.js";
import type { PollOption } from "./polls.js";
import { answerSession, answerWaitOffer, askBranchChange, branchChangeTarget, closeBooking, findSession, findWaitOffer, offerSlots, offerWaitlist, startBooking, sweep, type Outcome } from "./booking-flow.js";

export type SessionState = "disconnected" | "qr" | "connected" | "paused" | "error";

export type SessionRow = {
  clinic_id: string;
  state: SessionState;
  phone: string | null;
  last_connected_at: Date | null;
  enabled: boolean;
  dry_run: boolean;
  max_per_hour: number;
  max_per_day: number;
  window_start_hour: number;
  window_end_hour: number;
  last_error: string | null;
  /** Fase 5.2 (migración 035). */
  ai_enabled?: boolean;
  ai_knowledge_base?: string;
  ai_daily_limit?: number;
  /** Migración 038. */
  use_polls?: boolean;
  disconnected_at?: Date | null;
  disconnect_reason?: string | null;
};

/** Encuesta enviada bajo un recordatorio. `phone`: solo dígitos (58…). */
export type NewPoll = { clinicId: string; waMessageId: string; chatJid: string; phone: string; appointmentId: string; secretB64: string; options: string[] };
export type PollRow = { id: string; phone: string; chatJid: string; appointmentId: string; secretB64: string; options: string[]; handled: boolean };

export type OutboundJob = {
  id: string;
  clinic_id: string;
  kind: ReminderKind | BookingKind;
  to_phone: string;
  name: string;
  about?: string;
  doc?: string;
  clinic_name: string;
  starts_at: Date;
  attempts: number;
  offer?: OfferVars;
  /** Sede de la cita, si tiene una asignada. */
  branch?: BranchLine;
  appointment_id?: string;
  /** Fase 5.1: datos del paciente y del pedido espontáneo. */
  sex?: string | null;
  confirmed?: boolean;
  gestion?: GestionPayload;
  /** Fase 4: variables de los mensajes de agendamiento. */
  booking?: Omit<BookingVars, "now">;
};

/** Lo que el texto dice de la reprogramación (nunca el texto). */
export type RescheduleReply = { choice: Choice | null; refusesReschedule: boolean };

export type SessionPatch = Partial<Pick<SessionRow, "state" | "phone" | "last_connected_at" | "enabled" | "dry_run" | "last_error" | "disconnected_at" | "disconnect_reason">>;

/** `phone`: solo respuestas (nunca recordatorios) para ese chat. `excludePhones`: chats que se atienden aparte. */
export type ClaimFilter = { phone?: string; excludePhones?: string[] };

export interface Store {
  getSession(clinicId: string): Promise<SessionRow | null>;
  ensureSession(clinicId: string): Promise<SessionRow>;
  patchSession(clinicId: string, patch: SessionPatch): Promise<void>;
  listEnabledClinics(): Promise<string[]>;
  /** Anota desde cuándo está caída una sesión encendida (conserva la primera hora). */
  markDisconnected?(clinicId: string, reason: string): Promise<void>;
  savePoll?(poll: NewPoll): Promise<void>;
  findPoll?(clinicId: string, waMessageId: string): Promise<PollRow | null>;
  /** Voto de una encuesta: actúa una sola vez y solo sobre la cita de esa encuesta. */
  applyPollVote?(clinicId: string, poll: PollRow, option: PollOption, at: Date): Promise<"inactive" | "duplicate" | "handled">;
  /** Cuántos envíos (simulados o reales) hay en la bitácora desde `since`. */
  countDispatched(clinicId: string, since: Date): Promise<number>;
  /** Reclama la siguiente fila 'baileys' lista de ESTE consultorio (revalidada: cita activa, consentimiento, sin BAJA). */
  claimNext(clinicId: string, now: Date, filter?: ClaimFilter): Promise<OutboundJob | null>;
  /** Revalida justo antes de transmitir (consentimiento y BAJA pueden cambiar durante la pausa). */
  stillAllowed(job: OutboundJob, now: Date): Promise<boolean>;
  markSimulated(job: OutboundJob): Promise<void>;
  markSent(job: OutboundJob, providerId: string | null): Promise<void>;
  markFailedOrRetry(job: OutboundJob, code: string, now: Date): Promise<"retry" | "failed">;
  release(job: OutboundJob): Promise<void>;
  markSkipped(job: OutboundJob): Promise<void>;
  /** BAJA recibida: registra opt-out y apaga el consentimiento de ese número en ESTE consultorio. */
  registerOptOut(clinicId: string, phone: string): Promise<void>;
  registerInbound(clinicId: string, eventKey: string, phone: string, intent: string, needsReview: boolean): Promise<boolean>;
  /**
   * Fase 2: asocia la respuesta al último recordatorio y confirma o cancela la cita, todo en una transacción.
   * "inactive" = la automatización de este consultorio está apagada: no se toca ninguna cita.
   */
  applyReply(clinicId: string, eventKey: string, phone: string, intent: string, at: Date, detail?: ReplyDetail, reply?: RescheduleReply, booking?: BookingReply, gestion?: Gestion | null): Promise<"inactive" | "duplicate" | "handled">;
  /** Fase 4: vence ofertas de lista de espera (y pasa al siguiente) y sesiones de agendamiento. */
  sweepWaitlist?(clinicId: string, now: Date): Promise<void>;
  /**
   * Agradecimiento o despedida: encola «con mucho gusto» si el bot escribió en las últimas 24 h, una sola vez.
   * `answers` = el texto además sirve de respuesta («ok gracias»). "pass" = no es asunto de cortesía: seguir como siempre.
   */
  applyCourtesy(clinicId: string, eventKey: string, phone: string, at: Date, answers: boolean): Promise<"pass" | "duplicate" | "replied" | "silent">;
  /**
   * Alguien del consultorio escribió a mano a este número (fromMe que no envió el worker). Solo se anota si hay un
   * recordatorio reciente; nunca el texto. Desde entonces las respuestas sueltas del paciente no actúan.
   */
  registerManual(clinicId: string, messageId: string, phone: string, at: Date): Promise<void>;
}

const MAX_ATTEMPTS = 3;
const REPLY_WINDOW_MS = 72 * 3_600_000;
/** Margen entre el reloj de la base y la hora que WhatsApp le pone al mensaje. */
const CLOCK_SKEW_MS = 2 * 60_000;
/** Cuánto vale la pregunta «¿seguro que deseas cancelar?». */
const ASK_TTL_MS = 24 * 3_600_000;
const COURTESY_WINDOW_MS = 24 * 3_600_000;
/** Cuánto tiempo un «sí» o un día suelto contestan a la invitación a agendar. */
const INFO_REPLY_MS = 3_600_000;
const BY_PATIENT = "por el paciente (WhatsApp Web)";
/** Estados en los que la cita todavía está en pie y el paciente puede decir que no va. */
const OPEN = ["Pendiente", "Confirmada", "En camino"];
/** Acciones que dejan resuelta la pregunta «¿confirma que desea cancelar?». */
const ANSWERED = ["confirm", "cancelled_wa", "kept_wa", "reschedule_offered"];
const iso = (d: Date) => d.toISOString();

const quoted = (list: readonly string[]) => list.map((k) => `'${k}'`).join(",");
/** Mensajes de agendamiento: responden a quien escribió (puede no ser paciente todavía). `$n` = ahora. */
const conversational = (now: string) => `
  o.kind in (${quoted(BOOKING_KINDS)}) and not exists (select 1 from wa_optout x where x.phone = o.to_phone) and o.appt_starts_at > ${now}::timestamptz
  and (o.kind in ('booking_slots','booking_ask_name','booking_ask_doc','booking_ask_consent','booking_ask_branch')
      and exists (select 1 from wa_booking_sessions s where s.id=o.payload->>'sessionId' and s.clinic_id=o.clinic_id
        and s.step in ('need_name','need_doc','need_consent','choose_slot','choose_branch') and s.expires_at > ${now}::timestamptz)
    or o.kind='booking_confirmed' and (o.appointment_id is null or exists (select 1 from appointments c where c.id=o.appointment_id
      and c.clinic_id=o.clinic_id and c.status in ('Confirmada','En camino') and c.starts_at = o.appt_starts_at))
    or o.kind='waitlist_offer' and exists (select 1 from wa_waitlist w where w.id=o.payload->>'waitlistId' and w.clinic_id=o.clinic_id and w.status='offered')
    or o.kind='ai_reply' and o.created_at > ${now}::timestamptz - interval '1 hour'
    or o.kind in ('booking_canceled','waitlist_joined','waitlist_taken','gestion_info') and o.created_at > ${now}::timestamptz - interval '14 hours')`;

/** Reglas de elegibilidad, las mismas al reclamar y justo antes de enviar. `$n` = ahora. */
const eligible = (now: string, lead: string) => `
  a.clinic_id=o.clinic_id and p.clinic_id=o.clinic_id and p.whatsapp_opt_in = true
  and not exists (select 1 from wa_optout x where x.phone = o.to_phone)
  and (o.kind in ('cancel','ack_cancel') and a.status='Cancelada' and a.starts_at > ${now}::timestamptz
    or o.kind='ask_cancel' and a.status in ('Pendiente','Confirmada','En camino') and a.starts_at > ${now}::timestamptz
      and a.starts_at = o.appt_starts_at and o.created_at > ${now}::timestamptz - interval '24 hours'
    or o.kind='ack_query' and a.status in ('Pendiente','Confirmada','En camino') and a.starts_at > ${now}::timestamptz
      and a.starts_at = o.appt_starts_at and o.created_at > ${now}::timestamptz - interval '24 hours'
    or o.kind='ack_thanks' and o.created_at > ${now}::timestamptz - interval '2 hours'
    or o.kind='ack_confirm' and a.status in ('Confirmada','En camino') and a.starts_at > ${now}::timestamptz
    or o.kind in ('ack_reschedule_done','ack_reschedule_keep') and a.status in ('Pendiente','Confirmada','En camino')
      and a.starts_at > ${now}::timestamptz and a.starts_at = o.appt_starts_at
    or o.kind='ack_reschedule_offer' and a.status in ('Pendiente','Confirmada','En camino') and a.starts_at > ${now}::timestamptz
      and a.starts_at = o.appt_starts_at and o.created_at > ${now}::timestamptz - interval '24 hours'
      and exists (select 1 from wa_reschedule_offers f where f.clinic_id=o.clinic_id and f.phone=o.to_phone and f.appointment_id=o.appointment_id and f.status='open')
    or o.kind in ('r24','r2') and a.status in ('Pendiente','Confirmada') and a.starts_at > ${now}::timestamptz + interval '${lead}')`;

export class PgStore implements Store {
  constructor(private readonly pool: pg.Pool) {}

  static fromEnv(url: string): PgStore {
    const pool = new pg.Pool({ connectionString: url, max: 5 });
    pool.on("error", () => console.log(JSON.stringify({ event: "db_pool_error" }))); // sin detalle: podría traer la conexión
    return new PgStore(pool);
  }

  private lock?: pg.PoolClient;

  /** Un solo worker por base: dos a la vez duplicarían sesiones y se saltarían los topes. */
  async lockSingleInstance(onLost: () => void): Promise<boolean> {
    const client = await this.pool.connect();
    const got = (await client.query("select pg_try_advisory_lock(hashtext('citadent-wa-worker')) as ok")).rows[0]?.ok === true;
    if (!got) { client.release(); return false; }
    client.on("error", onLost);
    this.lock = client;
    return true;
  }

  /** Para el Cerebro Haiku (ai-brain.ts): consultas sueltas y transacciones con la misma conexión de siempre. */
  query<T>(text: string, params: unknown[] = []): Promise<T[]> {
    return this.q<T>(text, params);
  }
  transact<T>(fn: (q: Q) => Promise<T>): Promise<T> {
    return this.tx(fn);
  }

  async close() {
    this.lock?.release(true);
    await this.pool.end();
  }

  private async q<T>(text: string, params: unknown[] = []): Promise<T[]> {
    return (await this.pool.query(text, params)).rows as T[];
  }

  private async tx<T>(fn: (q: <R>(text: string, params?: unknown[]) => Promise<R[]>) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("begin");
      const result = await fn(async <R>(text: string, params: unknown[] = []) => (await client.query(text, params)).rows as R[]);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async getSession(clinicId: string) {
    return (await this.q<SessionRow>("select * from wa_sessions where clinic_id=$1", [clinicId]))[0] ?? null;
  }

  async ensureSession(clinicId: string) {
    await this.q("insert into wa_sessions (clinic_id) select id from clinics where id=$1 on conflict do nothing", [clinicId]);
    const row = await this.getSession(clinicId);
    if (!row) throw new Error("consultorio inexistente");
    return row;
  }

  async patchSession(clinicId: string, patch: SessionPatch) {
    const keys = Object.keys(patch) as (keyof SessionPatch)[];
    if (!keys.length) return;
    const sets = keys.map((k, i) => `${k}=$${i + 2}`);
    await this.q(`update wa_sessions set ${sets.join(", ")}, updated_at=now() where clinic_id=$1`, [clinicId, ...keys.map((k) => patch[k])]);
  }

  async listEnabledClinics() {
    return (await this.q<{ clinic_id: string }>("select clinic_id from wa_sessions where enabled")).map((r) => r.clinic_id);
  }

  async markDisconnected(clinicId: string, reason: string) {
    await this.q(
      "update wa_sessions set disconnected_at=coalesce(disconnected_at, now()), disconnect_reason=$2, updated_at=now() where clinic_id=$1 and enabled",
      [clinicId, reason.replace(/[^a-z0-9_.:-]/gi, "").slice(0, 40)],
    );
  }

  async savePoll(p: NewPoll) {
    await this.q(
      `insert into wa_polls (id, clinic_id, wa_message_id, chat_jid, phone_e164, kind, appointment_id, message_secret_b64, options_json)
       values ($1,$2,$3,$4,$5,'reminder_confirm',$6,$7,$8::jsonb) on conflict (clinic_id, wa_message_id) do nothing`,
      [randomUUID(), p.clinicId, p.waMessageId, p.chatJid, `+${p.phone}`, p.appointmentId, p.secretB64, JSON.stringify(p.options)],
    );
  }

  async findPoll(clinicId: string, waMessageId: string): Promise<PollRow | null> {
    const [r] = await this.q<{ id: string; chat_jid: string; phone_e164: string; appointment_id: string | null; message_secret_b64: string; options_json: string[]; handled_at: Date | null }>(
      "select id, chat_jid, phone_e164, appointment_id, message_secret_b64, options_json, handled_at from wa_polls where clinic_id=$1 and wa_message_id=$2",
      [clinicId, waMessageId],
    );
    if (!r?.appointment_id) return null;
    return { id: r.id, chatJid: r.chat_jid, phone: r.phone_e164.replace(/\D/g, ""), appointmentId: r.appointment_id, secretB64: r.message_secret_b64, options: r.options_json, handled: !!r.handled_at };
  }

  async applyPollVote(clinicId: string, poll: PollRow, option: PollOption, at: Date) {
    const intent = option === "Confirmar cita" ? "confirm" : option === "Reprogramar" ? "reschedule" : "cancel";
    // «explicit» solo para confirmar: cancelar siempre pasa por la pregunta.
    return this.applyReply(clinicId, `poll:${poll.id}`, poll.phone, intent, at, intent === "confirm" ? "explicit" : "plain",
      undefined, undefined, null, { id: poll.id, appointmentId: poll.appointmentId });
  }

  async countDispatched(clinicId: string, since: Date) {
    const [r] = await this.q<{ n: number }>("select count(*)::int as n from wa_dispatch_log where clinic_id=$1 and created_at >= $2::timestamptz", [clinicId, iso(since)]);
    return r?.n ?? 0;
  }

  listActiveBranches(clinicId: string) {
    return listActiveBranches((text, params) => this.q(text, params), clinicId);
  }

  async claimNext(clinicId: string, now: Date, filter: ClaimFilter = {}): Promise<OutboundJob | null> {
    // Atascado en 'sending' (caída del worker o de la base): no se sabe si salió, así que NO se reenvía.
    await this.q("update wa_outbound set status='failed', error_code='envio_incierto' where clinic_id=$1 and transport='baileys' and status='sending' and next_attempt_at < $2::timestamptz", [clinicId, iso(new Date(now.getTime() - 10 * 60_000))]);
    const rows = await this.q<{ id: string }>(
      `update wa_outbound set status='sending', attempts=attempts+1, next_attempt_at=$2::timestamptz
       where id = (
         select o.id from wa_outbound o left join appointments a on a.id=o.appointment_id left join patients p on p.id=o.patient_id
         where o.clinic_id=$1 and o.transport='baileys' and o.status='queued' and o.next_attempt_at <= $2::timestamptz
           and (${eligible("$2", "15 minutes")} or ${conversational("$2")})
           and ($3::text is null or o.to_phone=$3::text and o.kind not in ('r24','r2','cancel'))
           and not (o.to_phone = any($4::text[]) and o.kind not in ('r24','r2','cancel'))
         order by o.next_attempt_at limit 1 for update of o skip locked)
       returning id`,
      [clinicId, iso(now), filter.phone ?? null, filter.excludePhones ?? []],
    );
    if (!rows[0]) return null;
    return this.load(rows[0].id, clinicId);
  }

  private async loadBooking(id: string, clinicId: string): Promise<OutboundJob | null> {
    const [r] = await this.q<{ id: string; kind: BookingKind; to_phone: string; attempts: number; payload: BookingPayload | null; clinic_name: string; clinic_phone: string | null; full_name: string | null; sex: string | null; id_type: string | null; id_number: string | null; guardian_name: string | null; phone: string | null; draft_name: string | null; draft_doc: string | null; branch_name: string | null; branch_address: string | null }>(
      `select o.id, o.kind, o.to_phone, o.attempts, o.payload, c.name as clinic_name, c.phone as clinic_phone,
         p.full_name, p.sex, p.id_type, p.id_number, p.guardian_name, p.phone, s.draft_name, s.draft_doc, b.name as branch_name, b.address as branch_address
       from wa_outbound o join clinics c on c.id=o.clinic_id
         left join patients p on p.id=o.patient_id and p.clinic_id=o.clinic_id
         left join wa_booking_sessions s on s.id=o.payload->>'sessionId' and s.clinic_id=o.clinic_id
         left join appointments a on a.id=o.appointment_id and a.clinic_id=o.clinic_id
         left join clinic_branches b on b.id=coalesce(o.payload->>'branchId', a.branch_id) and b.clinic_id=o.clinic_id
       where o.id=$1 and o.clinic_id=$2 and o.kind = any($3)`,
      [id, clinicId, [...BOOKING_KINDS]],
    );
    if (!r) return null;
    if (!r.clinic_name?.trim()) {
      await this.q("update wa_outbound set status='skipped' where id=$1 and clinic_id=$2", [id, clinicId]);
      return null;
    }
    const payload = r.payload ?? {};
    const toGuardian = !!r.full_name && !r.phone && !!r.guardian_name;
    const name = fullName(toGuardian ? r.guardian_name : (r.full_name ?? r.draft_name));
    const doc = r.id_number ? maskDocument(r.id_number, r.id_type) : maskDocument(r.draft_doc);
    return {
      id: r.id, clinic_id: clinicId, kind: r.kind, to_phone: r.to_phone, name, clinic_name: r.clinic_name,
      starts_at: new Date(payload.startsAt ?? 0), attempts: r.attempts,
      booking: {
        ...payload, name, sex: toGuardian ? null : r.sex, about: toGuardian ? fullName(r.full_name) : "",
        // El documento solo va en el comprobante.
        doc: r.kind === "booking_confirmed" ? doc : "", clinic: r.clinic_name, clinicPhone: r.clinic_phone,
        branch: r.kind === "booking_confirmed" && r.branch_name ? { name: r.branch_name, address: r.branch_address ?? "" } : undefined,
      },
    };
  }

  private async load(id: string, clinicId: string): Promise<OutboundJob | null> {
    const [kind] = await this.q<{ kind: string }>("select kind from wa_outbound where id=$1 and clinic_id=$2", [id, clinicId]);
    if (kind && isBookingKind(kind.kind)) return this.loadBooking(id, clinicId);
    const [r] = await this.q<{ id: string; clinic_id: string; kind: ReminderKind; to_phone: string; full_name: string; id_type: string | null; id_number: string | null; guardian_name: string | null; guardian_phone: string | null; phone: string | null; clinic_name: string; starts_at: Date; attempts: number; appointment_id: string; sex: string | null; status: string; payload: GestionPayload | null; shared_phone: boolean; branch_name: string | null; branch_address: string | null }>(
      `select o.appointment_id, o.id, o.clinic_id, o.kind, o.to_phone, o.payload,
         exists (select 1 from wa_outbound g where g.clinic_id=o.clinic_id and g.to_phone=o.to_phone and g.appointment_id=o.appointment_id
           and g.payload->>'shared'='true') as shared_phone, p.sex, a.status, p.full_name, p.id_type, p.id_number, p.guardian_name, p.guardian_phone, p.phone, c.name as clinic_name, a.starts_at, o.attempts, b.name as branch_name, b.address as branch_address
       from wa_outbound o join appointments a on a.id=o.appointment_id and a.clinic_id=o.clinic_id
         join patients p on p.id=o.patient_id and p.clinic_id=o.clinic_id join clinics c on c.id=o.clinic_id
         left join clinic_branches b on b.id=a.branch_id and b.clinic_id=a.clinic_id
       where o.id=$1 and o.clinic_id=$2`,
      [id, clinicId],
    );
    if (!r || !r.clinic_name?.trim()) {
      if (r) await this.q("update wa_outbound set status='skipped' where id=$1 and clinic_id=$2", [id, clinicId]);
      return null;
    }
    let startsAt = new Date(r.starts_at);
    let offer: OfferVars | undefined;
    if (r.kind === "ack_reschedule_offer" || r.kind === "ack_reschedule_done") {
      const [f] = await this.q<{ slots: OfferVars["slots"]; chosen: { starts_at: string } | null; context: OfferVars["context"]; requested_date: string | null }>(
        `select slots, chosen, context, requested_date::text as requested_date from wa_reschedule_offers
         where clinic_id=$1 and phone=$2 and appointment_id=$3 and status=$4 order by updated_at desc limit 1`,
        [clinicId, r.to_phone, r.appointment_id, r.kind === "ack_reschedule_offer" ? "open" : "completed"],
      );
      if (!f) {
        await this.q("update wa_outbound set status='skipped' where id=$1 and clinic_id=$2", [id, clinicId]);
        return null;
      }
      // En modo prueba la cita no se movió: la hora nueva es la elegida.
      if (r.kind === "ack_reschedule_done") startsAt = new Date(f.chosen!.starts_at);
      else offer = { context: f.context, requestedDate: f.requested_date, slots: f.slots };
    }
    // Misma regla que la app: sin teléfono propio se escribe al representante, nombrando al paciente.
    const toGuardian = !r.phone && !!r.guardian_phone;
    const gestion = r.payload ?? undefined;
    // Teléfono de varios pacientes: no se sabe quién escribe, así que se nombra al paciente dentro de la frase.
    const shared = r.shared_phone;
    return {
      id: r.id, clinic_id: r.clinic_id, kind: r.kind, to_phone: r.to_phone,
      name: shared ? "" : fullName(toGuardian ? r.guardian_name : r.full_name),
      about: shared || toGuardian ? fullName(r.full_name) : "",
      sex: shared || toGuardian ? null : r.sex, confirmed: r.status !== "Pendiente", gestion,
      doc: maskDocument(r.id_number, r.id_type),
      clinic_name: r.clinic_name, starts_at: startsAt, attempts: r.attempts, offer, appointment_id: r.appointment_id,
      branch: r.branch_name ? { name: r.branch_name, address: r.branch_address ?? "" } : undefined,
    };
  }

  async stillAllowed(job: OutboundJob, now: Date) {
    const rows = await this.q(
      `select 1 from wa_outbound o left join appointments a on a.id=o.appointment_id left join patients p on p.id=o.patient_id
       where o.id=$1 and o.clinic_id=$2 and o.status='sending' and (${eligible("$3", "0 minutes")} or ${conversational("$3")})`,
      [job.id, job.clinic_id, iso(now)],
    );
    return rows.length > 0;
  }

  private async log(job: OutboundJob, mode: "dry_run" | "live", outcome: "simulated" | "sent" | "failed") {
    await this.q("insert into wa_dispatch_log (id, clinic_id, outbound_id, mode, outcome) values ($1,$2,$3,$4,$5)", [randomUUID(), job.clinic_id, job.id, mode, outcome]);
  }

  async markSimulated(job: OutboundJob) {
    // El simulacro no deja la fila como enviada: queda 'skipped' con código dry_run, y cuenta para los topes.
    await this.q("update wa_outbound set status='skipped', error_code='dry_run' where id=$1 and clinic_id=$2 and status='sending'", [job.id, job.clinic_id]);
    await this.startOfferClock(job);
    await this.log(job, "dry_run", "simulated");
  }

  async markSent(job: OutboundJob, providerId: string | null) {
    await this.q("update wa_outbound set status='sent', sent_at=now(), wamid=$3 where id=$1 and clinic_id=$2 and status='sending'", [job.id, job.clinic_id, providerId]);
    await this.startOfferClock(job);
    await this.log(job, "live", "sent");
  }

  async markFailedOrRetry(job: OutboundJob, code: string, now: Date) {
    const safe = code.replace(/[^a-z0-9_.:-]/gi, "").slice(0, 40) || "error";
    if (job.attempts >= MAX_ATTEMPTS) {
      await this.q("update wa_outbound set status='failed', error_code=$3 where id=$1 and clinic_id=$2", [job.id, job.clinic_id, safe]);
      await this.log(job, "live", "failed");
      return "failed" as const;
    }
    const wait = job.attempts === 1 ? 2 : 10;
    await this.q("update wa_outbound set status='queued', error_code=$3, next_attempt_at=$4::timestamptz where id=$1 and clinic_id=$2", [job.id, job.clinic_id, safe, iso(new Date(now.getTime() + wait * 60_000))]);
    await this.log(job, "live", "failed"); // cada intento cuenta para los topes
    return "retry" as const;
  }

  async release(job: OutboundJob) {
    await this.q("update wa_outbound set status='queued', attempts=greatest(attempts-1,0) where id=$1 and clinic_id=$2 and status='sending'", [job.id, job.clinic_id]);
  }

  /** Las 2 horas de la oferta cuentan desde que sale (puede esperar a la ventana de envío). */
  private async startOfferClock(job: OutboundJob) {
    if (job.kind === "waitlist_offer") {
      await this.q("update wa_waitlist set offer_expires_at = $3::timestamptz where id=$1 and clinic_id=$2 and status='offered'",
        [job.booking?.waitlistId, job.clinic_id, iso(new Date(Date.now() + 45 * 60_000))]);
    }
    if (isBookingKind(job.kind) && job.booking?.sessionId) {
      await this.q("update wa_booking_sessions set expires_at = $3::timestamptz where id=$1 and clinic_id=$2 and step in ('need_name','need_doc','need_consent','choose_slot')",
        [job.booking.sessionId, job.clinic_id, iso(new Date(Date.now() + 2 * 3_600_000))]);
    }
    if (job.kind !== "ack_reschedule_offer") return;
    await this.q(
      `update wa_reschedule_offers set expires_at = now() + interval '2 hours'
       where status='open' and (clinic_id, phone, appointment_id) in (select clinic_id, to_phone, appointment_id from wa_outbound where id=$1 and clinic_id=$2)`,
      [job.id, job.clinic_id],
    );
  }

  async markSkipped(job: OutboundJob) {
    await this.q("update wa_outbound set status='skipped' where id=$1 and clinic_id=$2 and status='sending'", [job.id, job.clinic_id]);
  }

  async registerOptOut(clinicId: string, phone: string) {
    await this.q("insert into wa_optout (phone, source) values ($1,'baileys_baja') on conflict (phone) do nothing", [phone]);
    // Pacientes de ESTE consultorio cuyo teléfono (en cualquier formato) coincide con los últimos 10 dígitos.
    await this.q(
      `update patients set whatsapp_opt_in=false
       where clinic_id=$1 and (right(regexp_replace(coalesce(phone,''),'\\D','','g'),10)=right($2,10) or right(regexp_replace(coalesce(guardian_phone,''),'\\D','','g'),10)=right($2,10))`,
      [clinicId, phone],
    );
    await this.q("update wa_outbound set status='skipped' where clinic_id=$1 and to_phone=$2 and status='queued'", [clinicId, phone]);
    await closeOffers((text, params) => this.q(text, params), clinicId, phone);
    await closeBooking((text, params) => this.q(text, params), clinicId, phone, true);
    // Con BAJA no se conserva la conversación. Nunca debe hacer fallar la BAJA (tabla de la migración 035).
    await this.q("delete from wa_ai_messages where clinic_id=$1 and phone=$2", [clinicId, phone]).catch(() => {});
  }

  async sweepWaitlist(clinicId: string, now: Date) {
    await this.tx(async (q) => {
      await q("select pg_advisory_xact_lock(hashtext($1))", [clinicId]);
      await sweep({ q, clinicId, now });
    });
    // La memoria de la IA solo sirve 24 h.
    await this.q("delete from wa_ai_messages where clinic_id=$1 and created_at < $2::timestamptz", [clinicId, iso(new Date(now.getTime() - 24 * 3_600_000))]).catch(() => {});
  }

  /** Solo se anota una BAJA, o la respuesta a un recordatorio enviado por ESTE consultorio: el resto del chat no es nuestro. */
  async registerInbound(clinicId: string, eventKey: string, phone: string, intent: string, needsReview: boolean) {
    let appointmentId: string | null = null;
    if (intent !== "optout") {
      const [out] = await this.q<{ appointment_id: string | null }>(
        `select appointment_id from wa_outbound where clinic_id=$1 and to_phone=$2 and status in ('sent','delivered','read')
           and sent_at > now() - interval '72 hours' order by sent_at desc limit 1`,
        [clinicId, phone],
      );
      if (!out) return true;
      appointmentId = out.appointment_id;
    }
    const action = intent === "cancel" || intent === "menu_3" ? "no_review"
      : intent === "reschedule" || intent === "menu_2" ? "reprog_review"
      : intent === "confirm" || intent === "menu_1" ? "confirm_review"
      : "baileys_fase1";
    const rows = await this.q<{ id: string }>(
      `insert into wa_inbound (id, event_key, from_phone, intent, action, needs_review, clinic_id, appointment_id, processed_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,now()) on conflict (event_key) do nothing returning id`,
      [randomUUID(), `baileys:${clinicId}:${eventKey}`, phone, intent, action, needsReview, clinicId, appointmentId],
    );
    return rows.length > 0;
  }

  async applyCourtesy(clinicId: string, eventKey: string, phone: string, at: Date, answers: boolean) {
    const session = await this.getSession(clinicId);
    if (!session?.enabled) return "pass" as const;
    const dry = session.dry_run !== false;

    return this.tx(async (q) => {
      await q("select pg_advisory_xact_lock(hashtext($1))", [clinicId]);
      const now = Date.now();
      const since = iso(new Date(now - COURTESY_WINDOW_MS));
      // Último saliente del bot a este teléfono (enviado, o simulado en modo prueba) antes del mensaje.
      const [last] = await q<{ kind: string; appointment_id: string; patient_id: string; said_at: Date }>(
        `select * from (
           select o.kind, o.appointment_id, o.patient_id,
             case when o.status='skipped' then
               (select max(l.created_at) from wa_dispatch_log l where l.outbound_id=o.id and l.clinic_id=o.clinic_id and l.mode='dry_run')
             else o.sent_at end as said_at
           from wa_outbound o
           where o.clinic_id=$1 and o.to_phone=$2 and o.transport='baileys' and o.appointment_id is not null and o.patient_id is not null
             and (o.status in ('sent','delivered','read') or ($3::boolean and o.status='skipped' and o.error_code='dry_run'))
         ) r where said_at > $4::timestamptz and said_at <= $5::timestamptz
         order by said_at desc limit 1`,
        [clinicId, phone, dry, since, iso(new Date(at.getTime() + CLOCK_SKEW_MS))],
      );
      if (!last) return "pass" as const;
      const thanked = (await q(
        "select 1 from wa_outbound where clinic_id=$1 and to_phone=$2 and kind='ack_thanks' and created_at > $3::timestamptz limit 1",
        [clinicId, phone, since],
      )).length > 0;
      const manual = (await q(
        "select 1 from wa_inbound where clinic_id=$1 and from_phone=$2 and action='manual_chat' and received_at > $3::timestamptz limit 1",
        [clinicId, phone, iso(new Date(new Date(last.said_at).getTime() - CLOCK_SKEW_MS))],
      )).length > 0;
      // «¿Seguro que deseas cancelar?» aún sin resolver (enviada o en cola): la respuesta la ve una persona.
      const asking = (await q(
        `select 1 from wa_inbound k where k.clinic_id=$1 and k.from_phone=$2 and k.action in ('ask_cancel','sim_ask_cancel') and k.received_at > $3::timestamptz
           and not exists (select 1 from wa_inbound d where d.clinic_id=k.clinic_id and d.appointment_id=k.appointment_id
             and d.action in ('confirm','cancelled_wa','kept_wa','reschedule_offered','sim_confirm','sim_cancelled_wa','sim_kept_wa','sim_reschedule_offered') and d.received_at > k.received_at)
         limit 1`,
        [clinicId, phone, since],
      )).length > 0;
      const lastKind = asking ? "ask_cancel" : last.kind === "ask_cancel" ? "answered" : last.kind;
      const decision = courtesyDecision({ lastKind, thanked, manual, answers });
      if (decision === "pass") return "pass" as const;

      const [inbound] = await q<{ id: string }>(
        `insert into wa_inbound (id, event_key, from_phone, intent, needs_review, clinic_id, appointment_id, received_at, processed_at)
         values ($1,$2,$3,'courtesy',false,$4,$5,clock_timestamp(),now()) on conflict (event_key) do nothing returning id`,
        [randomUUID(), `baileys:${clinicId}:${eventKey}`, phone, clinicId, last.appointment_id],
      );
      if (!inbound) return "duplicate" as const;
      // La respuesta sale por la cola de siempre: ventana horaria, topes, BAJA, consentimiento y modo prueba.
      const queued = decision === "reply" && (await this.enqueue(q, "ack_thanks", clinicId, phone, last.appointment_id, last.patient_id)).length > 0;
      await q("update wa_inbound set action=$2 where id=$1", [inbound.id, queued ? `${dry ? "sim_" : ""}ack_thanks` : "courtesy_silent"]);
      return queued ? ("replied" as const) : ("silent" as const);
    });
  }

  async registerManual(clinicId: string, messageId: string, phone: string, at: Date) {
    // Enviado por el propio worker (recordatorio, acuse, pregunta o aviso): no es un chat de recepción.
    if (isWorkerMessageId(messageId)) return;
    if ((await this.q("select 1 from wa_outbound where clinic_id=$1 and wamid=$2", [clinicId, messageId])).length) return;
    await this.tx(async (q) => {
      await q("select pg_advisory_xact_lock(hashtext($1))", [clinicId]);
      const recent = await q(
        `select 1 from wa_outbound o where o.clinic_id=$1 and o.to_phone=$2 and o.transport='baileys'
           and (o.kind in ('r24','r2') or o.payload->>'gestion'='true')
           and (o.sent_at > $3::timestamptz or o.status='queued' and o.payload->>'gestion'='true' or exists (select 1 from wa_dispatch_log l where l.outbound_id=o.id and l.clinic_id=o.clinic_id and l.created_at > $3::timestamptz))
         limit 1`,
        [clinicId, phone, iso(new Date(Date.now() - REPLY_WINDOW_MS))],
      );
      // Sin recordatorio reciente ni agendamiento en curso, el chat no es nuestro.
      const booking = await q(
        `select 1 from wa_booking_sessions where clinic_id=$1 and phone=$2 and step in ('need_name','need_doc','need_consent','choose_slot') and expires_at > $3::timestamptz
         union all select 1 from wa_waitlist where clinic_id=$1 and phone=$2 and status='offered'
         union all select 1 from wa_outbound where clinic_id=$1 and to_phone=$2 and kind='gestion_info' and created_at > $4::timestamptz limit 1`,
        [clinicId, phone, iso(new Date()), iso(new Date(Date.now() - INFO_REPLY_MS))],
      );
      // Con la IA encendida el asistente conversa con cualquiera: todo lo que recepción escriba a mano lo frena.
      const ai = (await q<{ ai: boolean | null }>("select (to_jsonb(w)->>'ai_enabled')::boolean as ai from wa_sessions w where clinic_id=$1", [clinicId]))[0]?.ai;
      if (!recent.length && !booking.length && !ai) return;
      const added = await q(
        `insert into wa_inbound (id, event_key, from_phone, intent, action, needs_review, clinic_id, received_at, processed_at)
         values ($1,$2,$3,'manual','manual_chat',false,$4,$5,now()) on conflict (event_key) do nothing returning id`,
        [randomUUID(), `manual:${clinicId}:${messageId}`, phone, clinicId, iso(at)],
      );
      // Una pregunta de cancelación aún sin enviar ya no debe interrumpir la conversación.
      if (!added.length) return;
      await q("update wa_outbound set status='skipped' where clinic_id=$1 and to_phone=$2 and kind in ('ask_cancel','ack_reschedule_offer','ack_query') and status='queued'", [clinicId, phone]);
      await closeBooking(q, clinicId, phone, false); // recepción toma la conversación
    });
  }

  async applyReply(clinicId: string, eventKey: string, phone: string, intent: string, at: Date, detail: ReplyDetail = "plain", reply: RescheduleReply = { choice: null, refusesReschedule: false }, booking: BookingReply = NO_BOOKING, gestion: Gestion | null = null, poll?: { id: string; appointmentId: string }) {
    const session = await this.getSession(clinicId);
    if (!session?.enabled) return "inactive" as const;
    const dry = session.dry_run !== false;
    // En modo prueba todo se anota como simulacro (sim_*) y la agenda no se toca.
    const tag = (action: string) => (dry ? `sim_${action}` : action);

    return this.tx(async (q) => {
      // El mismo candado que usa la agenda del panel: nadie mueve la cita mientras se decide.
      await q("select pg_advisory_xact_lock(hashtext($1))", [clinicId]);
      const now = new Date();
      // El voto se marca en la misma transacción: si algo falla, no se pierde.
      if (poll && !(await q("update wa_polls set handled_at=now() where id=$1 and clinic_id=$2 and handled_at is null returning id", [poll.id, clinicId])).length) {
        return "duplicate" as const;
      }
      // Recordatorios (y fichas o preguntas de un pedido espontáneo) de ESTE consultorio a ese teléfono, enviados (o
      // simulados, en modo prueba) antes del mensaje.
      const sent = await q<{ appointment_id: string; patient_id: string; status: string; starts_at: Date; same_time: boolean; reminded_at: Date; kind: string; created_at: Date }>(
        `select * from (
           select o.kind, o.created_at, o.appointment_id, a.patient_id, a.status, a.starts_at, a.starts_at = o.appt_starts_at as same_time,
             case when o.status='skipped' then
               (select max(l.created_at) from wa_dispatch_log l where l.outbound_id=o.id and l.clinic_id=o.clinic_id and l.mode='dry_run')
             else o.sent_at end as reminded_at
           from wa_outbound o join appointments a on a.id=o.appointment_id and a.clinic_id=o.clinic_id
           where o.clinic_id=$1 and o.to_phone=$2 and o.transport='baileys'
             and (o.kind in ('r24','r2') or o.kind in ('ack_query','ask_cancel') and o.payload->>'gestion'='true')
             and (o.status in ('sent','delivered','read') or ($3::boolean and o.status='skipped' and o.error_code='dry_run'))
             and ($6::text is null or o.appointment_id=$6::text)
         ) r where reminded_at > $4::timestamptz and reminded_at <= $5::timestamptz
         order by reminded_at desc`,
        [clinicId, phone, dry, iso(new Date(now.getTime() - REPLY_WINDOW_MS)), iso(new Date(at.getTime() + CLOCK_SKEW_MS)), poll?.appointmentId ?? null],
      );
      const last = sent[0];
      const ctx: Ctx = { q, clinicId, phone, dry, now };
      // Cambiar de sede la cita (solo con 2+ sedes activas; si no, el mensaje sigue su curso de siempre).
      if (booking.branchChange) {
        const moved = await this.branchChange(ctx, eventKey, gestion);
        if (moved) return moved;
      }
      // Un pedido nuevo y claro no lo absorbe la lista de horarios abierta (salvo que sea otro día para ella).
      // Un voto habla de SU cita: no contesta listas, avisos ni conversaciones abiertas.
      if (!poll && (!gestion || reply.choice)) {
        const answered = await this.offerReply(ctx, eventKey, intent, at, detail, reply.choice, last?.reminded_at);
        if (answered) return answered;
      }
      // Contestar un recordatorio vigente o la pregunta de cancelar manda sobre el pedido espontáneo.
      const openReminder = !!last && (last.kind === "r24" || last.kind === "r2") && OPEN.includes(last.status) && last.same_time && new Date(last.starts_at) > now;
      const answering = (openReminder && ["confirm", "cancel", "reschedule"].includes(intent))
        || (!!last && intent === "cancel" && (await this.lastSaid(ctx, at)) === "ask_cancel");
      if (gestion && !answering) {
        // Un aviso de lista de espera abierto se contesta primero.
        const waiting = (intent === "confirm" || (intent === "cancel" && detail !== "explicit")) && (await findWaitOffer(ctx))?.status === "offered";
        if (!waiting) {
          const done = await handleGestion(ctx, gestion, eventKey, (appointmentId, patientId) =>
            this.afterChange(q, clinicId, phone, "confirm", appointmentId, patientId));
          if (done) return done;
        }
      }
      const booked = poll ? null : await this.bookingReply(ctx, eventKey, intent, at, detail, reply.choice, booking, last?.reminded_at, !!gestion && answering);
      if (booked) return booked;
      if (!last) return "handled" as const; // Sin recordatorio reciente, el chat no es nuestro: no se anota.
      if (gestion || (poll && intent !== "reschedule")) await closeOffers(q, clinicId, phone);
      // Una pregunta espontánea se anotó en la misma transacción que la encoló (quizá en el mismo milisegundo).
      const reminded = new Date(last.kind === "ask_cancel" ? new Date(last.created_at).getTime() - 1 : last.reminded_at);

      const [inbound] = await q<{ id: string }>(
        `insert into wa_inbound (id, event_key, from_phone, intent, clinic_id, appointment_id, received_at)
         values ($1,$2,$3,$4,$5,$6,clock_timestamp()) on conflict (event_key) do nothing returning id`,
        [randomUUID(), `baileys:${clinicId}:${eventKey}`, phone, detail === "keep" && intent === "unknown" ? "keep" : intent, clinicId, last.appointment_id],
      );
      if (!inbound) return "duplicate" as const;

      const future = new Date(last.starts_at).getTime() > now.getTime();
      // Un mismo teléfono con citas de dos pacientes (representante): no se adivina cuál.
      const shared = sent.some((r) => r.patient_id !== last.patient_id && OPEN.includes(r.status) && new Date(r.starts_at).getTime() > now.getTime());
      let action = intent === "cancel" || intent === "menu_3" ? "no_review"
        : intent === "reschedule" || intent === "menu_2" ? "reprog_review"
        : intent === "confirm" || intent === "menu_1" ? "confirm_review"
        : "baileys_fase1";
      let review = true;

      // Si lo último que se le envió fue «¿confirma que desea cancelar?», 1/2/3 contestan ESA pregunta
      // (1 cancelar, 2 mantener, 3 reprogramar) y no el menú del recordatorio.
      const number = reply.choice?.type === "option" && reply.choice.n <= 3 ? reply.choice.n : null;
      const afterAsk = (number !== null || reply.choice?.type === "keep" || detail === "keep")
        && (await this.lastSaid(ctx, at)) === "ask_cancel";
      const pick = !afterAsk ? null : number ?? 2;

      const wantsNewTime = intent === "reschedule" && !reply.refusesReschedule && reply.choice?.type !== "keep";
      if (pick === null && wantsNewTime && !shared && future && last.same_time && OPEN.includes(last.status) && !(await sharedPhone(ctx))) {
        if (await this.manualSince(q, clinicId, phone, reminded)) action = "manual_hold";
        else if (await startOffer(ctx, last.appointment_id, reply.choice?.type === "date" ? reply.choice.date : gestion?.date ?? null)) {
          action = tag("reschedule_offered"); // queda visible hasta que el paciente elija
          if (!dry) await this.closeQuestion(q, clinicId, last.appointment_id);
        }
      } else if ((pick !== null || intent === "confirm" || intent === "cancel" || detail === "keep") && !shared) {
        const open = OPEN.includes(last.status) && last.same_time;
        if (!open) {
          action = "ignored"; // cancelada, atendida, reprogramada, no asistida o movida: no se resucita
          review = false;
        } else if (future) {
          // Pregunta pendiente: hecha para ESTA cita, después del último recordatorio, sin caducar ni resolver.
          const [question] = await q<{ received_at: Date }>(
            `select k.received_at from wa_inbound k where k.clinic_id=$1 and k.from_phone=$2 and k.appointment_id=$3 and k.action=$4
               and k.received_at > $5::timestamptz
               and not exists (select 1 from wa_inbound d where d.clinic_id=k.clinic_id and d.appointment_id=k.appointment_id
                 and d.action = any($6) and d.received_at > k.received_at)
             order by k.received_at desc limit 1`,
            [clinicId, phone, last.appointment_id, tag("ask_cancel"), iso(new Date(Math.max(reminded.getTime(), now.getTime() - ASK_TTL_MS))),
              ANSWERED.map(tag)],
          );
          const pending = !!question;
          // Recepción escribió a mano después del recordatorio: una palabra suelta puede estar contestándole. Si la
          // pregunta se hizo DESPUÉS de ese chat, lo que sigue contesta la pregunta.
          const manual = question
            ? (await q(
                "select 1 from wa_inbound where clinic_id=$1 and from_phone=$2 and action='manual_chat' and received_at > $3::timestamptz limit 1",
                [clinicId, phone, iso(new Date(question.received_at))],
              )).length > 0
            : await this.manualSince(q, clinicId, phone, reminded);
          // Hay una pregunta abierta por OTRA cita (y luego llegó este recordatorio): «CANCELAR» no dice cuál.
          const otherAsked = (await q(
            `select 1 from wa_inbound k join appointments a on a.id=k.appointment_id and a.clinic_id=k.clinic_id
             where k.clinic_id=$1 and k.from_phone=$2 and k.appointment_id<>$3 and k.action=$4 and k.received_at > $5::timestamptz
               and a.status = any($7) and a.starts_at > now()
               and not exists (select 1 from wa_inbound d where d.clinic_id=k.clinic_id and d.appointment_id=k.appointment_id
                 and d.action = any($6) and d.received_at > k.received_at)
             limit 1`,
            [clinicId, phone, last.appointment_id, tag("ask_cancel"), iso(new Date(now.getTime() - ASK_TTL_MS)),
              ANSWERED.map(tag), OPEN],
          )).length > 0;
          const keepCita = async () => {
            action = tag("kept_wa");
            if (!dry) await this.closeQuestion(q, clinicId, last.appointment_id);
            if (afterAsk) await requeue(ctx, "ack_reschedule_keep", last.appointment_id, last.patient_id);
          };
          // Paso 1 de la cancelación: la pregunta. Con la palabra CANCELAR (o tras la ficha) se repite si hace falta.
          const ask = async () => {
            const spontaneous = last.kind === "ack_query" || last.kind === "ask_cancel";
            // En modo prueba la pregunta de un recordatorio no se encola: solo se anota el simulacro.
            const asked = spontaneous || (poll && !dry)
              ? await requeue(ctx, "ask_cancel", last.appointment_id, last.patient_id, spontaneous ? { gestion: true, soft: !!poll } : { soft: true })
              : !dry && (detail === "explicit"
                ? await requeue(ctx, "ask_cancel", last.appointment_id, last.patient_id)
                : await this.askCancel(ctx, last.appointment_id, last.patient_id));
            action = dry ? "sim_ask_cancel" : asked ? "ask_cancel" : "no_review";
            // Con la pregunta en pie, «1» la contesta a ella y no a una lista de horarios que siguiera abierta.
            if (dry || asked) await closeOffers(q, clinicId, phone);
          };
          const cancelCita = async () => {
            if (dry) {
              action = "sim_cancelled_wa";
              await this.offerFreed(ctx, last.appointment_id);
              return;
            }
            const changed = await q(
              "update appointments set status='Cancelada', cancel_reason=$3, updated_at=now() where id=$1 and clinic_id=$2 and status = any($4) and starts_at > now() returning id",
              [last.appointment_id, clinicId, `Cancelada ${BY_PATIENT}`, OPEN],
            );
            if (changed.length) {
              await this.closeQuestion(q, clinicId, last.appointment_id);
              await closeOffers(q, clinicId, phone);
              await this.afterChange(q, clinicId, phone, "cancel", last.appointment_id, last.patient_id);
              await this.offerFreed(ctx, last.appointment_id);
            }
            action = changed.length ? "cancelled_wa" : "ignored";
            review = changed.length > 0; // para que el consultorio sepa que se liberó la hora
          };

          if (manual && (detail !== "explicit" || pick !== null)) {
            action = "manual_hold";
          } else if (intent === "cancel" && detail === "explicit" && otherAsked) {
            action = "no_review";
          } else if (intent === "cancel" && detail === "explicit") {
            // Nunca de golpe: «cancelar» solo ejecuta si contesta la pregunta, ya enviada, de ESTA cita.
            if (pending && (dry || (await this.lastSaid(ctx, at)) === "ask_cancel")) await cancelCita();
            else await ask();
          } else if (pick === 3) {
            // Reprogramar no cancela: se ofrecen los horarios libres de la Fase 3.
            if (!(await sharedPhone(ctx)) && (await startOffer(ctx, last.appointment_id, null))) {
              action = tag("reschedule_offered");
              if (!dry) await this.closeQuestion(q, clinicId, last.appointment_id);
            } else action = "reprog_review";
          } else if (pick !== null) {
            // Con la pregunta ya vencida o resuelta, un número no cambia nada: lo ve una persona.
            if (!pending) action = "no_review";
            else if (pick === 1) await cancelCita();
            else await keepCita();
          } else if (pending && (intent !== "confirm" || detail !== "explicit")) {
            // Tras la pregunta, «no» / «no cancelar» mantiene la cita. Un «sí» u «ok» suelto es dudoso (¿sí, cancele?
            // ¿sí, voy?): ni cancela ni confirma, y la pregunta sigue abierta. Nada de esto cancela.
            if (detail === "keep") await keepCita();
            else action = intent === "confirm" ? "ask_unclear" : "no_review";
          } else if (intent === "cancel") {
            await ask();
          } else if (intent === "confirm") {
            const changed = dry
              ? (last.status === "Pendiente" ? [1] : [])
              : await q(
                  "update appointments set status='Confirmada', updated_at=now() where id=$1 and clinic_id=$2 and status='Pendiente' and starts_at > now() returning id",
                  [last.appointment_id, clinicId],
                );
            if (changed.length) {
              action = tag("confirm");
              review = dry;
              if (!dry) {
                await this.closeQuestion(q, clinicId, last.appointment_id);
                await this.afterChange(q, clinicId, phone, "confirm", last.appointment_id, last.patient_id);
              }
            } else if (pending) {
              await keepCita(); // ya estaba confirmada y el paciente lo repite: se cierra la pregunta
            } else {
              action = "ignored";
              review = false;
            }
          }
        }
        // Cita en pie pero que ya empezó: queda para que la vea una persona.
      }
      await q("update wa_inbound set action=$2, needs_review=$3, processed_at=now() where id=$1", [inbound.id, action, review]);
      return "handled" as const;
    });
  }

  private async branchChange(c: Ctx, eventKey: string, gestion: Gestion | null) {
    const target = await branchChangeTarget(c);
    if (!target) return null;
    const [inbound] = await c.q<{ id: string }>(
      `insert into wa_inbound (id, event_key, from_phone, intent, clinic_id, appointment_id, received_at)
       values ($1,$2,$3,'booking',$4,$5,clock_timestamp()) on conflict (event_key) do nothing returning id`,
      [randomUUID(), `baileys:${c.clinicId}:${eventKey}`, c.phone, c.clinicId, target.id],
    );
    if (!inbound) return "duplicate" as const;
    const held = await this.manualSince(c.q, c.clinicId, c.phone, new Date(c.now.getTime() - MANUAL_MS));
    const out: Outcome = held ? { action: "manual_hold", review: true }
      : await askBranchChange(c, target, gestion?.kind === "reschedule" ? { date: gestion.date } : undefined);
    await c.q("update wa_inbound set action=$2, needs_review=$3, processed_at=now() where id=$1", [inbound.id, out.action, out.review]);
    return "handled" as const;
  }

  /** La cita cancelada deja un hueco: se avisa a la lista de espera de ese día. */
  private async offerFreed(c: Ctx, appointmentId: string) {
    const [a] = await c.q<{ starts_at: Date; ends_at: Date }>("select starts_at, ends_at from appointments where id=$1 and clinic_id=$2", [appointmentId, c.clinicId]);
    if (a) await offerWaitlist(c, new Date(a.starts_at), new Date(a.ends_at));
  }

  /**
   * Fase 4, después de las ofertas de reprogramación: aviso de lista de espera, sesión de agendamiento abierta o un
   * pedido de cita nuevo. Null = no es asunto de agendamiento; sigue el flujo de recordatorios.
   */
  private async bookingReply(c: Ctx, eventKey: string, intent: string, at: Date, detail: ReplyDetail, choice: Choice | null, b: BookingReply, remindedAt?: Date, existing = false) {
    // Lo que se le preguntó al paciente por último manda: un recordatorio o «¿seguro que cancela?» posteriores ganan.
    const [asked] = await c.q<{ at: Date | null }>(
      "select max(received_at) as at from wa_inbound where clinic_id=$1 and from_phone=$2 and action in ('ask_cancel','sim_ask_cancel') and needs_review",
      [c.clinicId, c.phone],
    );
    const other = Math.max(remindedAt ? new Date(remindedAt).getTime() : 0, asked?.at ? new Date(asked.at).getTime() : 0);
    const record = async (run: () => Promise<Outcome>) => {
      const [inbound] = await c.q<{ id: string }>(
        `insert into wa_inbound (id, event_key, from_phone, intent, clinic_id, received_at)
         values ($1,$2,$3,'booking',$4,clock_timestamp()) on conflict (event_key) do nothing returning id`,
        [randomUUID(), `baileys:${c.clinicId}:${eventKey}`, c.phone, c.clinicId],
      );
      if (!inbound) return "duplicate" as const;
      const out = await run();
      await c.q("update wa_inbound set action=$2, needs_review=$3, appointment_id=$4, processed_at=now() where id=$1",
        [inbound.id, out.action, out.review, out.appointmentId ?? null]);
      return "handled" as const;
    };

    const yes = intent === "confirm" && choice?.type !== "option";
    const no = intent === "cancel" && detail !== "explicit" && choice?.type !== "option";
    if (yes || no) {
      const offer = await findWaitOffer(c);
      if (offer && new Date(offer.updated_at).getTime() > other) {
        // «SI» solo vale si el aviso llegó a salir.
        const seen = await c.q(
          `select 1 from wa_outbound where clinic_id=$1 and to_phone=$2 and kind='waitlist_offer' and payload->>'waitlistId'=$3
             and (status in ('sending','sent','delivered','read') or ($4::boolean and status='skipped' and error_code='dry_run'))`,
          [c.clinicId, c.phone, offer.id, c.dry],
        );
        if (seen.length) return record(() => answerWaitOffer(c, offer, yes, at));
      }
    }

    const session = await findSession(c);
    // Contestación a la invitación (sin citas o número no registrado): se ofrecen horarios sin volver a saludar.
    const day = choice?.type === "date" ? choice.date : null;
    if (!existing && (day || (b.go && !b.courtesy) || b.request) && (!session || session.step === "choose_slot") && (await this.askedToBook(c, at))) {
      const date = day ?? (b.request ? b.date : null);
      const greet = b.request && b.salutes;
      if (session) return record(() => offerSlots(c, session.id, session.patient_id, date, { greet }));
      if (await this.manualSince(c.q, c.clinicId, c.phone, new Date(c.now.getTime() - MANUAL_MS))) {
        return record(async () => ({ action: "manual_hold", review: true }));
      }
      return record(() => startBooking(c, { ...b, date }, greet));
    }
    // «Cancelar mi cita» o «reprogramar» hablan de la cita que ya existe.
    const aboutAppointment = existing || (intent === "reschedule" && !choice) || (!!remindedAt && intent === "cancel" && detail === "explicit" && !b.stop);
    if (session && !aboutAppointment) {
      const reminderAnswer = ["confirm", "cancel", "reschedule", "menu_1", "menu_2", "menu_3"].includes(intent);
      if (!(reminderAnswer && other > new Date(session.updated_at).getTime())) return record(() => answerSession(c, session, b, choice));
    }
    if (session || !b.request || !["unknown", "menu_0"].includes(intent)) return null;
    // Recepción está conversando con este número: el asistente no se mete.
    if (await this.manualSince(c.q, c.clinicId, c.phone, new Date(c.now.getTime() - MANUAL_MS))) {
      return record(async () => ({ action: "manual_hold", review: true }));
    }
    return record(() => startBooking(c, b));
  }

  /** Tipo del último mensaje del bot que este teléfono pudo ver antes de escribir (enviado, o simulado en modo prueba). */
  private async lastSaid(c: Ctx, at: Date): Promise<string | null> {
    return (await this.lastMessage(c, at))?.kind ?? null;
  }

  /** ¿Lo último que vio fue la invitación a agendar, hace menos de una hora? */
  private async askedToBook(c: Ctx, at: Date) {
    const last = await this.lastMessage(c, at);
    return last?.kind === "gestion_info" && (last.v === "no_appt" || last.v === "not_found")
      && at.getTime() - new Date(last.said_at).getTime() <= INFO_REPLY_MS;
  }

  private async lastMessage(c: Ctx, at: Date) {
    const [last] = await c.q<{ kind: string; v: string | null; said_at: Date }>(
      `select kind, v, said_at from (
         select o.kind, o.payload->>'v' as v, case when o.status='skipped' then
             (select max(l.created_at) from wa_dispatch_log l where l.outbound_id=o.id and l.clinic_id=o.clinic_id and l.mode='dry_run')
           else o.sent_at end as said_at
         from wa_outbound o
         where o.clinic_id=$1 and o.to_phone=$2 and o.transport='baileys'
           and (o.status in ('sent','delivered','read') or ($3::boolean and o.status='skipped' and o.error_code='dry_run'))
       ) r where said_at <= $4::timestamptz
       order by said_at desc limit 1`,
      [c.clinicId, c.phone, c.dry, iso(new Date(at.getTime() + CLOCK_SKEW_MS))],
    );
    return last ?? null;
  }

  private async manualSince(q: Q, clinicId: string, phone: string, since: Date) {
    return (await q(
      "select 1 from wa_inbound where clinic_id=$1 and from_phone=$2 and action='manual_chat' and received_at > $3::timestamptz limit 1",
      [clinicId, phone, iso(new Date(since.getTime() - CLOCK_SKEW_MS))],
    )).length > 0;
  }

  /**
   * Con una oferta de horarios abierta, «1»–«4» y «0» eligen; no confirman ni cancelan. Null = no es asunto de la
   * oferta (no hay, la reemplazó un recordatorio posterior, es CANCELAR o vuelve a pedir reprogramar).
   */
  private async offerReply(c: Ctx, eventKey: string, intent: string, at: Date, detail: ReplyDetail, choice: Choice | null, remindedAt?: Date) {
    const [offer] = await c.q<OfferRow>(
      `select id, appointment_id, appt_starts_at, slots, created_at, updated_at, expires_at from wa_reschedule_offers
       where clinic_id=$1 and phone=$2 and status='open' and simulated=$3 and created_at <= $4::timestamptz for update`,
      [c.clinicId, c.phone, c.dry, iso(new Date(at.getTime() + CLOCK_SKEW_MS))],
    );
    if (!offer) return null;
    if (remindedAt && new Date(remindedAt) > new Date(offer.updated_at)) {
      await closeOffers(c.q, c.clinicId, c.phone);
      return null;
    }
    const expired = new Date(offer.expires_at) <= at;
    const number = choice?.type === "option" || choice?.type === "keep";
    if (expired) {
      if (intent === "reschedule") return null; // «2» tras vencer: se ofrecen horarios nuevos
      // Un número suelto poco después de vencer probablemente contesta la lista: no confirma ni cancela nada.
      if (!number || at.getTime() - new Date(offer.expires_at).getTime() > ASK_TTL_MS) {
        await c.q("update wa_reschedule_offers set status='expired', updated_at=clock_timestamp() where id=$1", [offer.id]);
        return null;
      }
    } else if ((intent === "cancel" && detail === "explicit" && !choice) || (intent === "reschedule" && !choice)) return null;

    const kind = choice?.type === "option" ? "reschedule_pick" : choice?.type === "keep" ? "reschedule_keep" : choice?.type === "date" ? "reschedule_date" : intent;
    const [inbound] = await c.q<{ id: string }>(
      `insert into wa_inbound (id, event_key, from_phone, intent, clinic_id, appointment_id, received_at)
       values ($1,$2,$3,$4,$5,$6,clock_timestamp()) on conflict (event_key) do nothing returning id`,
      [randomUUID(), `baileys:${c.clinicId}:${eventKey}`, c.phone, kind, c.clinicId, offer.appointment_id],
    );
    if (!inbound) return "duplicate" as const;
    let outcome = { action: expired ? "offer_expired" : "offer_unrecognized", review: true };
    if (!expired && (await this.manualSince(c.q, c.clinicId, c.phone, new Date(offer.created_at)))) outcome.action = "manual_hold";
    else if (!expired && choice) outcome = await answerOffer(c, offer, choice);
    await c.q("update wa_inbound set action=$2, needs_review=$3, processed_at=now() where id=$1", [inbound.id, outcome.action, outcome.review]);
    return "handled" as const;
  }

  /** La pregunta quedó resuelta: no se envía si seguía en cola, y sale de «por revisar». */
  private async closeQuestion(q: <R>(text: string, params?: unknown[]) => Promise<R[]>, clinicId: string, appointmentId: string) {
    await q("update wa_outbound set status='skipped' where clinic_id=$1 and appointment_id=$2 and kind='ask_cancel' and status='queued'", [clinicId, appointmentId]);
    await q("update wa_inbound set needs_review=false where clinic_id=$1 and appointment_id=$2 and action='ask_cancel'", [clinicId, appointmentId]);
  }

  /**
   * Encola «¿seguro que deseas cancelar?» por la cola de siempre. La clave única (cita, tipo, hora) da una sola
   * pregunta por cita y horario. False si no se puede preguntar (ya se hizo, BAJA o sin consentimiento).
   * Una pregunta hecha antes por un pedido espontáneo no cuenta: ante el recordatorio se pregunta de nuevo.
   */
  private async askCancel(c: Ctx, appointmentId: string, patientId: string) {
    if ((await this.enqueue(c.q, "ask_cancel", c.clinicId, c.phone, appointmentId, patientId)).length > 0) return true;
    const spontaneous = await c.q(
      "select 1 from wa_outbound where clinic_id=$1 and appointment_id=$2 and kind='ask_cancel' and payload->>'gestion'='true'",
      [c.clinicId, appointmentId],
    );
    return spontaneous.length > 0 && requeue(c, "ask_cancel", appointmentId, patientId);
  }

  private enqueue(
    q: <R>(text: string, params?: unknown[]) => Promise<R[]>,
    kind: ReminderKind, clinicId: string, phone: string, appointmentId: string, patientId: string,
  ) {
    return q<{ id: string }>(
      `insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, transport)
       select $1, a.clinic_id, a.id, a.patient_id, $5, $6, a.starts_at, $7, 'baileys'
       from appointments a join patients p on p.id=a.patient_id and p.clinic_id=a.clinic_id
       where a.id=$2 and a.clinic_id=$3 and a.patient_id=$4 and p.whatsapp_opt_in = true
         and not exists (select 1 from wa_optout x where x.phone=$6)
       on conflict (appointment_id, kind, appt_starts_at) do nothing returning id`,
      [randomUUID(), appointmentId, clinicId, patientId, kind, phone, `wa_web_${kind}`],
    );
  }

  /** Auditoría y acuse de un cambio hecho por el paciente, dentro de la misma transacción. */
  private async afterChange(
    q: <R>(text: string, params?: unknown[]) => Promise<R[]>,
    clinicId: string, phone: string, intent: "confirm" | "cancel", appointmentId: string, patientId: string,
  ) {
    const confirm = intent === "confirm";
    // La auditoría exige un usuario: el que creó la cita (igual que las respuestas por la API de Meta).
    await q(
      `insert into audit_log (clinic_id, user_id, action, entity, entity_id, detail)
       select clinic_id, created_by, 'cita_estado', 'appointment', id, $3 from appointments where id=$1 and clinic_id=$2`,
      [appointmentId, clinicId, `${confirm ? "Confirmada" : "Cancelada"} ${BY_PATIENT}`],
    );
    if (!confirm) {
      await q("update wa_outbound set status='skipped' where clinic_id=$1 and appointment_id=$2 and status='queued'", [clinicId, appointmentId]);
    }
    // El acuse va por la cola de siempre: ventana horaria, topes, pausas, BAJA, consentimiento y modo prueba.
    // La clave única (cita, tipo, hora) impide repetirlo.
    await this.enqueue(q, confirm ? "ack_confirm" : "ack_cancel", clinicId, phone, appointmentId, patientId);
  }
}
