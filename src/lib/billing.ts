import { branchFor } from "./branches";
import { audit, newId, User, UserError } from "./core";
import { requireAdmin, requireCaja } from "./permisos";
import { Query, sql, transaction } from "./db";
import { bsFromUsd, Currency, formatBs, formatRate, formatUsd, methodOf, parseCents, parseRate, cuadra, enUsd, saldoDe, seExcede } from "./money";
import { datosDe, doctorDe } from "./doctors";
import { getPatient } from "./patients";
import { fechaValorDe, rateFor, tasaDelDia } from "./rates";
import { dateKey, formatDate, isDateKey } from "./time";
import { porNombre } from "./lista-precios";
import { clave, nombreLimpio } from "./precios";

export type Item = { name: string; usd_cents: number; bs_cents: number };
export type Charge = {
  id: string; patient_id: string; patient_name: string; on_date: string; items: Item[]; rate: string;
  total_usd_cents: number; total_bs_cents: number; bill_name: string; bill_id: string; bill_address: string;
  paid_usd_cents: number; voided: string | null;
  invoice_number: string | null; control_number: string | null; invoice_date: string | null; credit_note: string | null;
  doctor_id: string | null; doctor_name: string | null; doctor_specialty: string | null; created_at: Date;
};
export type Payment = {
  id: string; charge_id: string; on_date: string; method: string; currency: Currency; amount_cents: number; rate: string;
  usd_cents: number; bs_cents: number; reference: string; voided: string | null; group_id: string | null; branch_id: string | null;
};

export const balanceOf = (charge: Charge) => (charge.voided ? 0 : saldoDe(charge.total_usd_cents, charge.paid_usd_cents));

/** Fecha de una operación: hoy o antes, nunca futura. */
export function operationDate(value: string | undefined): string {
  const day = value || dateKey();
  if (!isDateKey(day) || day > dateKey()) throw new UserError("La fecha no es válida: no puede ser futura.");
  return day;
}

/** La tasa escrita en el formulario manda; si va vacía se usa la guardada para ese día. */
export async function operationRate(user: User, day: string, typed: string, query: Query): Promise<string> {
  if (typed.trim()) {
    const rate = parseRate(typed);
    if (!rate) throw new UserError("La tasa no es válida.");
    return rate;
  }
  const saved = await rateFor(user, day, query);
  if (!saved) throw new UserError((await tasaDelDia(user, day, query)).aviso);
  return saved.rate;
}

/** Evita que dos cobros a la vez pasen el mismo saldo. */
export const lockMoney = (query: Query, user: User) => query("select pg_advisory_xact_lock(hashtext($1))", [`caja:${user.clinicId}`]);

const number = (value: unknown) => Number(value);

/**
 * La misma operación (misma clave del formulario) se guarda una sola vez: un reintento devuelve lo ya creado.
 * Se llama con la caja bloqueada. Sin clave válida (pantallas anteriores) se guarda como siempre.
 */
export async function once(query: Query, user: User, opKey: string | undefined, kind: string, create: () => Promise<string>): Promise<string> {
  if (!opKey || !/^[A-Za-z0-9-]{8,64}$/.test(opKey)) return create();
  const [done] = await query<{ kind: string; result_id: string }>("select kind, result_id from money_ops where clinic_id=$1 and op_key=$2", [user.clinicId, opKey]);
  if (done) {
    if (done.kind !== kind) throw new UserError("Actualice la pantalla y vuelva a intentarlo.");
    return done.result_id;
  }
  const id = await create();
  await query("insert into money_ops (clinic_id, op_key, kind, result_id) values ($1,$2,$3,$4)", [user.clinicId, opKey, kind, id]);
  return id;
}

const CHARGE_SELECT = `select c.id, c.patient_id, p.full_name as patient_name, to_char(c.on_date,'YYYY-MM-DD') as on_date, c.items, c.rate::text as rate,
  c.total_usd_cents, c.total_bs_cents, c.bill_name, c.bill_id, c.bill_address, c.doctor_id, c.doctor_name, c.doctor_specialty, c.created_at,
  coalesce((select sum(y.usd_cents) from payments y where y.charge_id=c.id
     and not exists (select 1 from voids v where v.kind='payment' and v.target_id=y.id)),0) as paid_usd_cents,
  (select v.reason from voids v where v.kind='charge' and v.target_id=c.id) as voided,
  f.number as invoice_number, f.control_number, to_char(f.issued_on,'YYYY-MM-DD') as invoice_date,
  (select n.number from invoices n where n.charge_id=c.id and n.kind='nota_credito' order by n.seq desc limit 1) as credit_note
  from charges c join patients p on p.id=c.patient_id
  left join lateral (select * from invoices i where i.charge_id=c.id and i.kind='factura' order by i.seq desc limit 1) f on true`;

const toCharge = (row: Charge): Charge => ({
  ...row,
  total_usd_cents: number(row.total_usd_cents),
  total_bs_cents: number(row.total_bs_cents),
  paid_usd_cents: number(row.paid_usd_cents),
});

export async function chargesWhere(user: User, where: string, params: unknown[], query: Query = sql): Promise<Charge[]> {
  requireCaja(user);
  const rows = await query<Charge>(`${CHARGE_SELECT} where c.clinic_id=$1 and ${where} order by c.on_date desc, c.created_at desc`, [user.clinicId, ...params]);
  return rows.map(toCharge);
}

export async function getCharge(user: User, id: string, query: Query = sql): Promise<Charge | null> {
  return (await chargesWhere(user, "c.id=$2", [id], query))[0] ?? null;
}

export async function paymentsWhere(user: User, where: string, params: unknown[]): Promise<Payment[]> {
  requireCaja(user);
  const rows = await sql<Payment>(
    `select y.id, y.charge_id, to_char(y.on_date,'YYYY-MM-DD') as on_date, y.method, y.currency, y.amount_cents, y.rate::text as rate,
       y.usd_cents, y.bs_cents, y.reference, y.group_id, y.branch_id, (select v.reason from voids v where v.kind='payment' and v.target_id=y.id) as voided
     from payments y where y.clinic_id=$1 and ${where} order by y.on_date, y.created_at, y.id`,
    [user.clinicId, ...params],
  );
  return rows.map((r) => ({ ...r, amount_cents: number(r.amount_cents), usd_cents: number(r.usd_cents), bs_cents: number(r.bs_cents) }));
}

export type PaymentLine = { method: string; amount: string; reference?: string };
/** Un solo medio: method y amount. Pago mixto: `tramos` y el total en USD que deben sumar. */
export type PaymentInput = PaymentLine & { rate: string; date?: string; branchId?: string; tramos?: PaymentLine[]; total?: string };

const hayPago = (p: PaymentInput) => (p.tramos ? p.tramos.some((t) => t.amount.trim()) || !!p.total?.trim() : !!p.amount.trim());

/** Valida todos los tramos antes de guardar el primero. Devuelve el primer pago. */
async function insertPayments(query: Query, user: User, charge: Charge, input: PaymentInput) {
  const day = operationDate(input.date);
  const lines = input.tramos ? input.tramos.filter((t) => t.amount.trim()) : [input];
  if (!lines.length) throw new UserError("Escriba el monto de cada forma de pago.");
  let total: number | null = null;
  if (input.tramos) {
    total = parseCents(input.total ?? "");
    if (!total) throw new UserError("Escriba el total en USD de este pago.");
  }
  const rate = await operationRate(user, day, input.rate, query);
  // Se calculan una vez y quedan guardados: lo cobrado nunca se recalcula.
  const parts = lines.map((line) => {
    const method = methodOf(line.method);
    if (!method) throw new UserError("Elija la forma de pago.");
    const amount = parseCents(line.amount);
    if (!amount) throw new UserError("El monto del pago no es válido.");
    const usd = enUsd(amount, method.currency, rate);
    const bs = method.currency === "VES" ? amount : bsFromUsd(amount, rate);
    return { method, amount, usd, bs, reference: (line.reference ?? "").trim().slice(0, 40) };
  });
  const sum = parts.reduce((t, p) => t + p.usd, 0);
  if (total !== null && !cuadra(sum, total)) {
    throw new UserError(`Las formas de pago suman ${formatUsd(sum)} y el total es ${formatUsd(total)}.`);
  }
  const balance = balanceOf(charge);
  if (seExcede(sum, balance)) throw new UserError(`El pago (${formatUsd(sum)}) supera el saldo de ${formatUsd(balance)}.`);
  const branchId = await branchFor(query, user, input.branchId);
  const group = parts.length > 1 ? newId("mix") : null;
  let first = "";
  for (const p of parts) {
    const id = newId("pag");
    first ||= id;
    await query(
      `insert into payments (id, clinic_id, charge_id, on_date, method, currency, amount_cents, rate, usd_cents, bs_cents, reference, created_by, group_id, branch_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [id, user.clinicId, charge.id, day, p.method.key, p.method.currency, p.amount, rate, p.usd, p.bs, p.reference, user.id, group, branchId],
    );
    await audit(query, user, "pago_registrado", "payment", id, await fechaValorDe(user, rate, day, query));
  }
  return first;
}

export type ChargeInput = {
  patientId: string;
  date?: string;
  rate: string;
  items: { name: string; usd: string }[];
  billName?: string;
  billId?: string;
  billAddress?: string;
  payment?: PaymentInput;
  doctorId?: string;
  opKey?: string;
};

export function createCharge(user: User, input: ChargeInput) {
  requireCaja(user);
  const lines = input.items.filter((i) => i.name.trim() || i.usd.trim());
  if (!lines.length) throw new UserError("Agregue al menos un concepto.");
  return transaction(async (query) => {
    await lockMoney(query, user);
    return once(query, user, input.opKey, "cobro", async () => {
      const patient = await getPatient(user, input.patientId, query);
      if (!patient) throw new UserError("Paciente no encontrado.");
      const day = operationDate(input.date);
      const rate = await operationRate(user, day, input.rate, query);
      const items: Item[] = lines.map((line) => {
        const usd = parseCents(line.usd);
        if (!line.name.trim() || !usd) throw new UserError("Cada concepto necesita descripción y precio en USD.");
        return { name: line.name.trim().slice(0, 160), usd_cents: usd, bs_cents: bsFromUsd(usd, rate) };
      });
      const doctorId = await doctorDe(query, user, input.doctorId);
      const firma = await datosDe(query, user, doctorId);
      const id = newId("cob");
      const document = patient.id_number ? `${patient.id_type}-${patient.id_number}` : "";
      await query(
        `insert into charges (id, clinic_id, patient_id, on_date, items, rate, total_usd_cents, total_bs_cents, bill_name, bill_id, bill_address, created_by, doctor_id, doctor_name, doctor_specialty)
         values ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [id, user.clinicId, patient.id, day, JSON.stringify(items), rate,
          items.reduce((t, i) => t + i.usd_cents, 0), items.reduce((t, i) => t + i.bs_cents, 0),
          (input.billName?.trim() || patient.full_name).slice(0, 120), (input.billId?.trim() || document).slice(0, 20),
          (input.billAddress?.trim() || patient.address || "").slice(0, 200), user.id, doctorId, firma.nombre, firma.especialidad],
      );
      await audit(query, user, "cobro_creado", "charge", id, await fechaValorDe(user, rate, day, query));
      if (input.payment && hayPago(input.payment)) {
        await insertPayments(query, user, (await getCharge(user, id, query))!, { ...input.payment, date: day, rate });
      }
      return id;
    });
  });
}

export function addPayment(user: User, chargeId: string, input: PaymentInput, opKey?: string) {
  requireCaja(user);
  return transaction(async (query) => {
    await lockMoney(query, user);
    return once(query, user, opKey, `pago:${chargeId}`, async () => {
      const charge = await getCharge(user, chargeId, query);
      if (!charge) throw new UserError("Cobro no encontrado.");
      if (charge.voided) throw new UserError("Ese cobro está anulado.");
      return insertPayments(query, user, charge, input);
    });
  });
}

export function recordInvoice(user: User, chargeId: string, input: { number: string; control: string; date?: string; creditNote?: boolean }) {
  const numberText = input.number.trim().slice(0, 30);
  requireCaja(user);
  if (!numberText) throw new UserError("Escriba el número que asignó el medio autorizado.");
  return transaction(async (query) => {
    await lockMoney(query, user);
    const charge = await getCharge(user, chargeId, query);
    if (!charge) throw new UserError("Cobro no encontrado.");
    const kind = input.creditNote ? "nota_credito" : "factura";
    if (kind === "factura" && charge.voided) throw new UserError("Ese cobro está anulado.");
    if (kind === "nota_credito" && !(charge.voided && charge.invoice_number)) {
      throw new UserError("La nota de crédito solo corresponde a un cobro anulado que ya tenía factura.");
    }
    const repeated = await query<{ charge_id: string }>(
      `select i.charge_id from invoices i where i.clinic_id=$1 and i.kind=$2 and i.number=$3 and i.charge_id<>$4
         and i.seq = (select max(seq) from invoices x where x.charge_id=i.charge_id and x.kind=i.kind)`,
      [user.clinicId, kind, numberText, chargeId],
    );
    if (repeated.length) throw new UserError("Ese número ya está anotado en otro cobro.");
    const id = newId("fac");
    await query(
      "insert into invoices (id, clinic_id, charge_id, kind, number, control_number, issued_on, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8)",
      [id, user.clinicId, chargeId, kind, numberText, input.control.trim().slice(0, 30), operationDate(input.date), user.id],
    );
    await audit(query, user, "factura_anotada", "charge", chargeId, `${kind} ${numberText}`);
  });
}

export type VoidKind = "charge" | "payment" | "expense";
const VOID_TABLE: Record<VoidKind, string> = { charge: "charges", payment: "payments", expense: "expenses" };

export function voidRecord(user: User, kind: VoidKind, id: string, reason: string) {
  requireAdmin(user);
  const text = reason.trim().slice(0, 300);
  if (text.length < 3) throw new UserError("Escriba el motivo de la anulación.");
  return transaction(async (query) => {
    await lockMoney(query, user);
    const found = await query(`select 1 from ${VOID_TABLE[kind]} where id=$1 and clinic_id=$2`, [id, user.clinicId]);
    if (!found.length) throw new UserError("Registro no encontrado.");
    if ((await query("select 1 from voids where kind=$1 and target_id=$2", [kind, id])).length) throw new UserError("Ya estaba anulado.");
    if (kind === "charge" && (await getCharge(user, id, query))!.paid_usd_cents > 0) {
      throw new UserError("Ese cobro tiene pagos. Anule primero los pagos.");
    }
    await query("insert into voids (id, clinic_id, kind, target_id, reason, created_by) values ($1,$2,$3,$4,$5,$6)", [
      newId("anu"), user.clinicId, kind, id, text, user.id,
    ]);
    await audit(query, user, "anulacion", kind, id, text);
  });
}

/** Texto para pasar al portal del SENIAT o al medio autorizado. La app no emite la factura. */
export function invoiceText(charge: Charge): string {
  return [
    `Cliente: ${charge.bill_name}`,
    `Cédula o RIF: ${charge.bill_id || "FALTA"}`,
    ...(charge.bill_address ? [`Dirección: ${charge.bill_address}`] : []),
    "",
    ...charge.items.map((i) => `${i.name} (E) — ${formatBs(i.bs_cents)}`),
    "",
    `Total: ${formatBs(charge.total_bs_cents)}`,
    `Referencia: ${formatUsd(charge.total_usd_cents)} a tasa BCV ${formatRate(charge.rate)} del ${formatDate(charge.on_date)}`,
    "Contribuyentes Formales del IVA",
  ].join("\n");
}

export type Service = { id: string; name: string; price_usd_cents: number };

export async function listServices(user: User): Promise<Service[]> {
  requireCaja(user);
  const rows = await sql<Service>("select id, name, price_usd_cents from services where clinic_id=$1 and active order by name", [user.clinicId]);
  return rows.map((r) => ({ ...r, price_usd_cents: number(r.price_usd_cents) })).sort(porNombre);
}

/** Candado por consultorio: agregar a mano e importar a la vez no repiten un tratamiento. */
export const lockPrices = (query: Query, user: User) => query("select pg_advisory_xact_lock(hashtext($1))", [`precios:${user.clinicId}`]);

export function addService(user: User, name: string, price: string) {
  requireAdmin(user);
  const label = name.trim().slice(0, 80);
  const cents = parseCents(price);
  if (label.length < 2 || !cents) throw new UserError("Escriba el nombre y el precio en USD.");
  return transaction(async (query) => {
    await lockPrices(query, user);
    const actuales = await query<Service>("select id, name, price_usd_cents from services where clinic_id=$1 and active", [user.clinicId]);
    const hay = actuales.find((s) => clave(nombreLimpio(s.name)) === clave(nombreLimpio(label)));
    if (hay) throw new UserError(`«${hay.name}» ya está en la lista (${formatUsd(Number(hay.price_usd_cents))}). Para cambiar su precio, quítelo y agréguelo de nuevo, o impórtelo.`);
    const id = newId("srv");
    await query("insert into services (id, clinic_id, name, price_usd_cents) values ($1,$2,$3,$4)", [id, user.clinicId, label, cents]);
    await audit(query, user, "precio_agregado", "service", id);
  });
}

export function removeService(user: User, id: string) {
  requireAdmin(user);
  return transaction(async (query) => {
    await query("update services set active=false where id=$1 and clinic_id=$2", [id, user.clinicId]);
    await audit(query, user, "precio_quitado", "service", id);
  });
}

export type FiscalData = { legal_name: string; rif: string; address: string };

export async function fiscalData(user: User): Promise<FiscalData> {
  const [row] = await sql<FiscalData>(
    "select coalesce(legal_name,'') as legal_name, coalesce(rif,'') as rif, coalesce(address,'') as address from clinics where id=$1",
    [user.clinicId],
  );
  return row;
}

export function saveFiscalData(user: User, data: FiscalData) {
  requireAdmin(user);
  return transaction(async (query) => {
    await query("update clinics set legal_name=$2, rif=$3, address=$4 where id=$1", [
      user.clinicId, data.legal_name.trim().slice(0, 120) || null, data.rif.trim().toUpperCase().slice(0, 20) || null, data.address.trim().slice(0, 200) || null,
    ]);
    await audit(query, user, "datos_fiscales", "clinic", user.clinicId);
  });
}
