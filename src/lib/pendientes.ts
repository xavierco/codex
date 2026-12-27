/** Las tres listas de «Pendientes»: citas recuperables, etapas aceptadas sin cita y pagos por verificar. */
import { lockMoney } from "./billing";
import { audit, type User, UserError } from "./core";
import { sql, transaction } from "./db";
import type { Currency } from "./money";
import { puede, requireAdmin, requireCaja } from "./permisos";
import { BUSY, type Status } from "./statuses";
import { addDays, caracasInstant, dateKey } from "./time";

export const DIAS_RECUPERABLES = 60;
/** El efectivo se cuenta en el arqueo; lo demás se comprueba contra el banco o la plataforma. */
export const SIN_VERIFICACION = ["efectivo_usd", "efectivo_bs"];

/** El paciente `p` (de una fila con clinic_id $1) sin cita en pie por delante. $2 = estados que ocupan, $3 = ahora. */
const SIN_CITA_FUTURA = `not exists (select 1 from appointments f where f.clinic_id=$1 and f.patient_id=p.id and f.status = any($2) and f.status <> 'Atendida' and f.ends_at > $3)`;

const CONTACTO = `coalesce(p.phone, p.guardian_phone) as phone, p.whatsapp_opt_in,
  exists (select 1 from wa_optout o where o.phone = regexp_replace(coalesce(p.phone, p.guardian_phone, ''), '\\D', '', 'g')) as baja`;

type Contacto = { patient_id: string; patient_name: string; phone: string | null; whatsapp_opt_in: boolean | null; baja: boolean };
export type CitaRecuperable = Contacto & { id: string; starts_at: Date; status: Status; reason: string };

/** Una por paciente (la última cancelada o sin asistir), si después no se atendió ni tiene otra agendada. */
export async function citasRecuperables(user: User, now: Date = new Date()): Promise<CitaRecuperable[]> {
  const desde = caracasInstant(addDays(dateKey(now), -DIAS_RECUPERABLES), "00:00")!;
  const rows = await sql<CitaRecuperable>(
    `select * from (
       select distinct on (a.patient_id) a.id, a.patient_id, p.full_name as patient_name, ${CONTACTO}, a.starts_at, a.status, a.reason
       from appointments a join patients p on p.id=a.patient_id and p.clinic_id=a.clinic_id
       where a.clinic_id=$1 and a.status in ('Cancelada','No asistió') and a.starts_at >= $4 and ${SIN_CITA_FUTURA}
         and not exists (select 1 from appointments d where d.clinic_id=$1 and d.patient_id=a.patient_id and d.status='Atendida' and d.starts_at > a.starts_at)
       order by a.patient_id, a.starts_at desc
     ) t order by starts_at desc`,
    [user.clinicId, BUSY, now.toISOString(), desde.toISOString()],
  );
  return rows;
}

export type EtapaSinCita = Contacto & { stage_id: string; budget_id: string; budget_title: string; stage_name: string; status: "aceptada" | "en_curso" };

export async function etapasSinCita(user: User, now: Date = new Date()): Promise<EtapaSinCita[]> {
  requireCaja(user);
  return sql<EtapaSinCita>(
    `select s.id as stage_id, b.id as budget_id, b.title as budget_title, s.name as stage_name, s.status, p.id as patient_id, p.full_name as patient_name, ${CONTACTO}
     from budget_stages s
     join budgets b on b.id=s.budget_id and b.clinic_id=s.clinic_id
     join patients p on p.id=b.patient_id and p.clinic_id=s.clinic_id
     where s.clinic_id=$1 and s.status in ('aceptada','en_curso') and not b.archived and ${SIN_CITA_FUTURA}
     order by s.accepted_at nulls last, p.full_name, s.position`,
    [user.clinicId, BUSY, now.toISOString()],
  );
}

export type PagoPorVerificar = {
  id: string; charge_id: string; patient_name: string; on_date: string; method: string; currency: Currency;
  amount_cents: number; reference: string;
};

export async function pagosPorVerificar(user: User): Promise<PagoPorVerificar[]> {
  requireAdmin(user);
  const rows = await sql<PagoPorVerificar>(
    `select y.id, y.charge_id, p.full_name as patient_name, to_char(y.on_date,'YYYY-MM-DD') as on_date, y.method, y.currency, y.amount_cents, y.reference
     from payments y join charges c on c.id=y.charge_id and c.clinic_id=y.clinic_id join patients p on p.id=c.patient_id
     where y.clinic_id=$1 and y.method <> all($2)
       and not exists (select 1 from voids v where v.kind='payment' and v.target_id=y.id)
       and not exists (select 1 from payment_verifications k where k.payment_id=y.id)
     order by y.on_date desc, y.created_at desc`,
    [user.clinicId, SIN_VERIFICACION],
  );
  return rows.map((r) => ({ ...r, amount_cents: Number(r.amount_cents) }));
}

export async function verificadosRecientes(user: User, limit = 10) {
  requireAdmin(user);
  const rows = await sql<{ id: string; charge_id: string; patient_name: string; method: string; currency: Currency; amount_cents: number; by: string; verified_at: Date }>(
    `select y.id, y.charge_id, p.full_name as patient_name, y.method, y.currency, y.amount_cents, u.full_name as by, k.verified_at
     from payment_verifications k join payments y on y.id=k.payment_id and y.clinic_id=k.clinic_id
     join charges c on c.id=y.charge_id join patients p on p.id=c.patient_id join users u on u.id=k.verified_by
     where k.clinic_id=$1 order by k.verified_at desc limit ${Number(limit)}`,
    [user.clinicId],
  );
  return rows.map((r) => ({ ...r, amount_cents: Number(r.amount_cents) }));
}

/** Repetirlo no cambia quién ni cuándo lo verificó primero. */
export function verificarPago(user: User, paymentId: string): Promise<void> {
  requireAdmin(user);
  return transaction(async (query) => {
    await lockMoney(query, user);
    const [pago] = await query<{ method: string }>("select method from payments where id=$1 and clinic_id=$2", [paymentId, user.clinicId]);
    if (!pago) throw new UserError("Pago no encontrado.");
    if (SIN_VERIFICACION.includes(pago.method)) throw new UserError("El efectivo se comprueba en el arqueo de caja.");
    if ((await query("select 1 from voids where kind='payment' and target_id=$1", [paymentId])).length) throw new UserError("Ese pago está anulado.");
    const [nuevo] = await query(
      "insert into payment_verifications (payment_id, clinic_id, verified_by) values ($1,$2,$3) on conflict (payment_id) do nothing returning payment_id",
      [paymentId, user.clinicId, user.id],
    );
    if (nuevo) await audit(query, user, "pago_verificado", "payment", paymentId);
  });
}

/** Cuántas cosas hay en las listas que este perfil puede ver. */
export async function totalPendientes(user: User): Promise<number> {
  const citas = (await citasRecuperables(user)).length;
  const etapas = puede(user, "/pacientes/[id]/presupuestos") ? (await etapasSinCita(user)).length : 0;
  const pagos = puede(user, "ver:pagos-por-verificar") ? (await pagosPorVerificar(user)).length : 0;
  return citas + etapas + pagos;
}
