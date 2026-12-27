/** Presupuestos (planes de tratamiento) con etapas opcionales. No son dinero cobrado: se pueden editar. */
import { audit, newId, type User, UserError } from "./core";
import { type Query, sql, transaction } from "./db";
import { parseCents } from "./money";
import { getPatient } from "./patients";
import { requireCaja } from "./permisos";
import { clave, nombreLimpio } from "./precios";
import { bloqueada, type BudgetItem, type BudgetStage, ESTADOS_ETAPA, transiciones } from "./budget-totals";

export type Budget = { id: string; patient_id: string; title: string; archived: boolean; created_at: Date; items: BudgetItem[]; stages: BudgetStage[] };

export async function listBudgets(user: User, patientId: string): Promise<Budget[]> {
  requireCaja(user);
  return load(user, "patient_id=$2 and not archived", patientId);
}

export async function getBudget(user: User, id: string): Promise<Budget | null> {
  requireCaja(user);
  return (await load(user, "id=$2", id ?? ""))[0] ?? null;
}

async function load(user: User, where: string, param: string): Promise<Budget[]> {
  const budgets = await sql<Budget>(
    `select id, patient_id, title, archived, created_at from budgets where clinic_id=$1 and ${where} order by created_at desc, id`, [user.clinicId, param]);
  if (!budgets.length) return [];
  const ids = budgets.map((_, i) => `$${i + 2}`).join(",");
  const params = [user.clinicId, ...budgets.map((b) => b.id)];
  const stages = await sql<BudgetStage & { budget_id: string }>(
    `select id, budget_id, name, position, status, accepted_at from budget_stages where clinic_id=$1 and budget_id in (${ids}) order by position, created_at, id`, params);
  const items = await sql<BudgetItem & { budget_id: string }>(
    `select id, budget_id, stage_id, name, usd_cents from budget_items where clinic_id=$1 and budget_id in (${ids}) order by position, created_at, id`, params);
  return budgets.map((b) => ({
    ...b,
    stages: stages.filter((s) => s.budget_id === b.id),
    items: items.filter((i) => i.budget_id === b.id).map((i) => ({ ...i, usd_cents: Number(i.usd_cents) })),
  }));
}

const lock = (query: Query, user: User) => query("select pg_advisory_xact_lock(hashtext($1))", [`presupuestos:${user.clinicId}`]);

/** Toda edición: candado, el presupuesto es de este consultorio y sigue abierto, y queda en la auditoría. */
function change<T>(user: User, budgetId: string, action: string, fn: (query: Query) => Promise<T>): Promise<T> {
  requireCaja(user);
  return transaction(async (query) => {
    await lock(query, user);
    const [found] = await query("select 1 from budgets where id=$1 and clinic_id=$2 and not archived", [budgetId, user.clinicId]);
    if (!found) throw new UserError("Presupuesto no encontrado.");
    const result = await fn(query);
    await audit(query, user, action, "budget", budgetId);
    return result;
  });
}

export function createBudget(user: User, patientId: string, title: string): Promise<string> {
  requireCaja(user);
  return transaction(async (query) => {
    if (!(await getPatient(user, patientId, query))) throw new UserError("Paciente no encontrado.");
    const id = newId("pre");
    await query("insert into budgets (id, clinic_id, patient_id, title, created_by) values ($1,$2,$3,$4,$5)", [
      id, user.clinicId, patientId, title.trim().slice(0, 80) || "Plan de tratamiento", user.id,
    ]);
    await audit(query, user, "presupuesto_creado", "budget", id);
    return id;
  });
}

async function ownStage(query: Query, user: User, budgetId: string, stageId: string): Promise<BudgetStage> {
  const [row] = await query<BudgetStage>("select id, name, position, status, accepted_at from budget_stages where id=$1 and budget_id=$2 and clinic_id=$3", [stageId, budgetId, user.clinicId]);
  if (!row) throw new UserError("Etapa no encontrada.");
  return row;
}

const ACEPTADA = "El paciente ya aceptó esa etapa: no se cambia. Agregue una etapa nueva.";

/** La etapa propia que aún admite cambios en su contenido. */
async function openStage(query: Query, user: User, budgetId: string, stageId: string) {
  if (bloqueada(await ownStage(query, user, budgetId, stageId))) throw new UserError(ACEPTADA);
}

/** El tratamiento, solo si no está en una etapa aceptada. */
async function openItem(query: Query, user: User, budgetId: string, itemId: string) {
  const [item] = await query<{ stage_id: string | null; name: string; usd_cents: number }>(
    "select stage_id, name, usd_cents from budget_items where id=$1 and budget_id=$2 and clinic_id=$3", [itemId, budgetId, user.clinicId]);
  if (!item) throw new UserError("Tratamiento no encontrado.");
  if (item.stage_id) await openStage(query, user, budgetId, item.stage_id);
  return item;
}

const nextPosition = async (query: Query, table: "budget_stages" | "budget_items", budgetId: string) =>
  Number((await query<{ n: number }>(`select coalesce(max(position),0)+1 as n from ${table} where budget_id=$1`, [budgetId]))[0].n);

/** Sin precio escrito, vale el de la lista de precios para ese mismo nombre. */
export function addItem(user: User, budgetId: string, input: { name: string; usd: string; stageId?: string }) {
  return change(user, budgetId, "presupuesto_item", async (query) => {
    const name = input.name.trim().slice(0, 160);
    let cents = parseCents(input.usd);
    if (!input.usd.trim() && name) {
      const services = await query<{ name: string; price_usd_cents: number }>("select name, price_usd_cents from services where clinic_id=$1 and active", [user.clinicId]);
      cents = Number(services.find((s) => clave(nombreLimpio(s.name)) === clave(nombreLimpio(name)))?.price_usd_cents ?? 0);
    }
    if (!name || !cents) throw new UserError("Escriba el tratamiento y su precio en USD.");
    if (input.stageId) await openStage(query, user, budgetId, input.stageId);
    const id = newId("pit");
    await query("insert into budget_items (id, clinic_id, budget_id, stage_id, name, usd_cents, position) values ($1,$2,$3,$4,$5,$6,$7)", [
      id, user.clinicId, budgetId, input.stageId || null, name, cents, await nextPosition(query, "budget_items", budgetId),
    ]);
    return id;
  });
}

export function removeItem(user: User, budgetId: string, itemId: string) {
  return change(user, budgetId, "presupuesto_item_quitado", async (query) => {
    const item = await openItem(query, user, budgetId, itemId);
    await query("delete from budget_items where id=$1 and budget_id=$2 and clinic_id=$3", [itemId, budgetId, user.clinicId]);
    await audit(query, user, "presupuesto_item_detalle", "budget", budgetId, `Quitado: ${item.name} · ${item.usd_cents} centavos USD`);
  });
}

export function assignItem(user: User, budgetId: string, itemId: string, stageId: string) {
  return change(user, budgetId, "presupuesto_item_movido", async (query) => {
    if (stageId) await openStage(query, user, budgetId, stageId);
    await openItem(query, user, budgetId, itemId);
    await query("update budget_items set stage_id=$4 where id=$1 and budget_id=$2 and clinic_id=$3", [itemId, budgetId, user.clinicId, stageId || null]);
  });
}

export function addStage(user: User, budgetId: string, name: string): Promise<string> {
  return change(user, budgetId, "etapa_creada", async (query) => {
    const position = await nextPosition(query, "budget_stages", budgetId);
    const id = newId("eta");
    await query("insert into budget_stages (id, clinic_id, budget_id, name, position) values ($1,$2,$3,$4,$5)", [
      id, user.clinicId, budgetId, name.trim().slice(0, 60) || `Etapa ${position}`, position,
    ]);
    return id;
  });
}

export function updateStage(user: User, budgetId: string, stageId: string, input: { name?: string; status?: string }) {
  if (input.status !== undefined && !ESTADOS_ETAPA.some((e) => e.key === input.status)) throw new UserError("Estado no válido.");
  if (input.name !== undefined && !input.name.trim()) throw new UserError("Escriba el nombre de la etapa.");
  return change(user, budgetId, "etapa_editada", async (query) => {
    const stage = await ownStage(query, user, budgetId, stageId);
    const name = input.name?.trim().slice(0, 60);
    const status = (input.status ?? stage.status) as BudgetStage["status"];
    if (name !== undefined && name !== stage.name && bloqueada(stage)) throw new UserError(ACEPTADA);
    if (!transiciones(stage).includes(status)) throw new UserError("Ese cambio de estado no se permite: el paciente ya aceptó la etapa.");
    const accepts = ["aceptada", "en_curso", "completada"].includes(status);
    await query("update budget_stages set name=coalesce($2,name), status=$3, accepted_at=coalesce(accepted_at, case when $4::boolean then now() end) where id=$1", [
      stageId, name ?? null, status, accepts,
    ]);
    if (status !== stage.status) await audit(query, user, "etapa_estado", "budget", budgetId, `${stage.name}: ${stage.status} → ${status}`);
  });
}

/** Sube (-1) o baja (+1) una etapa; las posiciones quedan 1, 2, 3… */
export function moveStage(user: User, budgetId: string, stageId: string, step: -1 | 1) {
  return change(user, budgetId, "etapa_movida", async (query) => {
    const ids = (await query<{ id: string }>("select id from budget_stages where budget_id=$1 and clinic_id=$2 order by position, created_at, id", [budgetId, user.clinicId])).map((r) => r.id);
    const at = ids.indexOf(stageId);
    if (at < 0) throw new UserError("Etapa no encontrada.");
    const to = at + step;
    if (to < 0 || to >= ids.length) return;
    [ids[at], ids[to]] = [ids[to], ids[at]];
    for (const [i, id] of ids.entries()) await query("update budget_stages set position=$2 where id=$1", [id, i + 1]);
  });
}

export function archiveBudget(user: User, budgetId: string) {
  return change(user, budgetId, "presupuesto_archivado", (query) => query("update budgets set archived=true where id=$1 and clinic_id=$2", [budgetId, user.clinicId]));
}
