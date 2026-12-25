import type { Query } from "@/lib/db";
import { toWaPhone } from "./phone";

const BUTTON_ID_RE = /^o:([A-Za-z0-9-]{8,64}):(?:confirm|camino|cancel|no|reprog|stop)$/;
const ACTIVE = ["Pendiente", "Confirmada", "En camino"];
const SENT = ["sent", "delivered", "read"];

export type Association = { outboundId: string; appointmentId: string; via: "button" | "context" | "phone" };

/** Función pura: devuelve el único elemento si hay exactamente uno; si no, null. */
export function uniqueOrNull<T>(items: readonly T[]): T | null {
  return items.length === 1 ? items[0] : null;
}

/** Función pura: extrae el id de wa_outbound de un payload de botón `o:<id>:<accion>`. */
export function outboundIdFromPayload(payload: string | undefined): string | null {
  const m = payload ? BUTTON_ID_RE.exec(payload) : null;
  return m ? m[1] : null;
}

/** Función pura: el teléfono normalizado (phone o guardian_phone) coincide con el remitente. */
export function phoneMatches(row: { phone: string | null; guardian_phone: string | null }, from: string): boolean {
  return toWaPhone(row.phone ?? "") === from || toWaPhone(row.guardian_phone ?? "") === from;
}

type OutRow = { id: string; appointment_id: string | null; to_phone: string };

/** Pasos 1 y 2: payload de botón y, si no, context.id contra wa_outbound.wamid. */
export async function matchOutbound(
  query: Query,
  from: string,
  buttonPayload: string | undefined,
  contextWamid: string | undefined,
): Promise<Association | null> {
  const outId = outboundIdFromPayload(buttonPayload);
  if (outId) {
    const [row] = await query<OutRow>("select id, appointment_id, to_phone from wa_outbound where id=$1", [outId]);
    if (row && row.to_phone === from && row.appointment_id) {
      return { outboundId: row.id, appointmentId: row.appointment_id, via: "button" };
    }
  }
  if (contextWamid) {
    const rows = await query<OutRow>("select id, appointment_id, to_phone from wa_outbound where wamid=$1 and to_phone=$2", [contextWamid, from]);
    const row = uniqueOrNull(rows);
    if (row && row.appointment_id) return { outboundId: row.id, appointmentId: row.appointment_id, via: "context" };
  }
  return null;
}

/** Paso 3: solo si el teléfono tiene exactamente una cita activa en las próximas 48 h y un recordatorio enviado. */
export async function matchByPhone(query: Query, from: string): Promise<Association | null> {
  const national = from.slice(2);
  const rows = await query<{ appointment_id: string; phone: string | null; guardian_phone: string | null }>(
    `select a.id as appointment_id, p.phone, p.guardian_phone
     from appointments a join patients p on p.id = a.patient_id
     where a.status = any($1) and a.starts_at >= now() and a.starts_at < now() + interval '48 hours'
       and (right(regexp_replace(coalesce(p.phone, ''), '[^0-9]', '', 'g'), 10) = $2
         or right(regexp_replace(coalesce(p.guardian_phone, ''), '[^0-9]', '', 'g'), 10) = $2)`,
    [ACTIVE, national],
  );
  const one = uniqueOrNull(rows.filter((r) => phoneMatches(r, from)));
  if (!one) return null;
  const [out] = await query<{ id: string }>(
    "select id from wa_outbound where appointment_id=$1 and to_phone=$2 and status = any($3) order by sent_at desc nulls last limit 1",
    [one.appointment_id, from, SENT],
  );
  return out ? { outboundId: out.id, appointmentId: one.appointment_id, via: "phone" } : null;
}

/** Ids de pacientes (en cualquier consultorio) cuyo teléfono normalizado coincide. */
export async function patientIdsForPhone(query: Query, from: string): Promise<string[]> {
  const national = from.slice(2);
  const rows = await query<{ id: string; phone: string | null; guardian_phone: string | null }>(
    `select id, phone, guardian_phone from patients
     where right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 10) = $1
        or right(regexp_replace(coalesce(guardian_phone, ''), '[^0-9]', '', 'g'), 10) = $1`,
    [national],
  );
  return rows.filter((r) => phoneMatches(r, from)).map((r) => r.id);
}
