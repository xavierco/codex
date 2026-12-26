/** Arqueo de caja: lo que se cobró en un día contra lo contado. Cada cierre queda guardado tal como se hizo. */
import { consolidado, desglose, type Cobrado, type LineaCierre } from "./arqueo-calculo";
import { lockMoney, once, operationDate } from "./billing";
import { audit, newId, type User, UserError } from "./core";
import { type Query, sql, transaction } from "./db";
import { METHODS, parseCents } from "./money";
import { requireAdmin } from "./permisos";

export type Cierre = { id: string; on_date: string; branch_id: string | null; branch_name: string; lines: LineaCierre[]; notes: string; by: string; created_at: Date };

async function sede(query: Query, user: User, branchId: string): Promise<string> {
  if (!branchId) return "";
  const [row] = await query<{ name: string }>("select name from clinic_branches where id=$1 and clinic_id=$2", [branchId, user.clinicId]);
  if (!row) throw new UserError("Sede no encontrada.");
  return row.name;
}

/** Cada tramo de un pago mixto es un pago: entra aquí por su propio medio. Los anulados no suman. */
async function cobrosDelDia(query: Query, user: User, day: string, branchId: string): Promise<Cobrado[]> {
  const rows = await query<Cobrado>(
    `select y.method, y.currency, y.amount_cents, y.usd_cents, y.bs_cents from payments y
     where y.clinic_id=$1 and y.on_date=$2 ${branchId ? "and y.branch_id=$3" : ""}
       and not exists (select 1 from voids v where v.kind='payment' and v.target_id=y.id)`,
    branchId ? [user.clinicId, day, branchId] : [user.clinicId, day],
  );
  return rows.map((r) => ({ ...r, amount_cents: Number(r.amount_cents), usd_cents: Number(r.usd_cents), bs_cents: Number(r.bs_cents) }));
}

export async function arqueoDelDia(user: User, day?: string, branchId = "") {
  requireAdmin(user);
  const date = operationDate(day);
  await sede(sql, user, branchId);
  const medios = desglose(await cobrosDelDia(sql, user, date, branchId));
  return { day: date, medios, total: consolidado(medios) };
}

export async function cierres(user: User, branchId = "", limit = 30): Promise<Cierre[]> {
  requireAdmin(user);
  return sql<Cierre>(
    `select c.id, to_char(c.on_date,'YYYY-MM-DD') as on_date, c.branch_id, c.branch_name, c.lines, c.notes, u.full_name as by, c.created_at
     from cash_closings c join users u on u.id=c.created_by
     where c.clinic_id=$1 ${branchId ? "and c.branch_id=$2" : ""} order by c.on_date desc, c.created_at desc limit ${Number(limit)}`,
    branchId ? [user.clinicId, branchId] : [user.clinicId],
  );
}

export type CierreInput = { day?: string; branchId?: string; counted: Record<string, string>; notes?: string };

export function cerrarCaja(user: User, input: CierreInput, opKey?: string): Promise<string> {
  requireAdmin(user);
  const day = operationDate(input.day);
  const branchId = input.branchId ?? "";
  return transaction(async (query) => {
    await lockMoney(query, user);
    return once(query, user, opKey, "cierre", async () => {
      const branchName = await sede(query, user, branchId);
      const medios = desglose(await cobrosDelDia(query, user, day, branchId));
      const lines: LineaCierre[] = METHODS.flatMap((m) => {
        const expected = medios.find((x) => x.method === m.key)?.amount ?? 0;
        const typed = (input.counted[m.key] ?? "").trim();
        if (!typed) {
          if (expected) throw new UserError(`Falta lo contado en ${m.label} (escriba 0 si no hay nada).`);
          return [];
        }
        const counted = parseCents(typed);
        if (counted === null) throw new UserError(`El monto contado en ${m.label} no es válido.`);
        return [{ method: m.key, currency: m.currency, expected, counted }];
      });
      if (!lines.length) throw new UserError("No hay cobros ni montos contados en este día.");
      const id = newId("cie");
      await query("insert into cash_closings (id, clinic_id, on_date, branch_id, branch_name, lines, notes, created_by) values ($1,$2,$3,$4,$5,$6::jsonb,$7,$8)", [
        id, user.clinicId, day, branchId || null, branchName, JSON.stringify(lines), (input.notes ?? "").trim().slice(0, 500), user.id,
      ]);
      await audit(query, user, "caja_cerrada", "cash_closing", id, day);
      return id;
    });
  });
}
