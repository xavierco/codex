/**
 * Los números de «Reportes». Entró = pagos vigentes por su fecha, con la tasa guardada en cada uno. Gastó = gastos
 * vigentes (la nota de crédito resta); los de Bs. con la tasa guardada al anotarlos o, si no, la de su fecha.
 * Los totales usan las mismas consultas que Caja y la Relación del mes.
 */
import { balanceOf, type Charge, chargesWhere, type Payment, paymentsWhere } from "./billing";
import type { User } from "./core";
import { sql } from "./db";
import { hayVarios, medicos } from "./doctors";
import { Expense, expensesBetween } from "./expenses";
import { formatBs, formatRate, formatUsd, methodOf, usdFromBs } from "./money";
import { requireAdmin } from "./permisos";
import { rateFor } from "./rates";
import { addDays, dateKey, formatDate, isDateKey } from "./time";
import type { Cell, Sheet } from "./xlsx";

/** En pantalla los montos redondos van sin «,00». */
export const usd = (cents: number) => formatUsd(cents).replace(/,00$/, "");
export const bs = (cents: number) => formatBs(cents).replace(/,00$/, "");

const fecha = (day: string, opciones: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("es-VE", { timeZone: "UTC", ...opciones }).format(new Date(`${day}T12:00:00Z`));
export const larga = (day: string) => fecha(day, { day: "numeric", month: "long" });
export const corta = (day: string) => fecha(day, { day: "numeric", month: "short" });
export const completa = (day: string) => fecha(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
export const dias = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const tramo = (a: string, b: string) => (a === b ? larga(a) : a.slice(0, 7) === b.slice(0, 7) ? `${Number(a.slice(8))} al ${larga(b)}` : `${larga(a)} al ${larga(b)}`);
const plural = (n: number, uno: string, varios = `${uno}s`) => `${n} ${n === 1 ? uno : varios}`;

export const PERIODOS = [["hoy", "Hoy"], ["ayer", "Ayer"], ["semana", "Esta semana"], ["mes", "Este mes"], ["fechas", "Elegir fechas"]] as const;
export type Periodo = (typeof PERIODOS)[number][0];

export type Rango = {
  periodo: Periodo; desde: string; hasta: string; antes: [string, string];
  /** «que ayer (día completo)», para la frase; `corto` para las tarjetas. */
  contra: string; corto: string; nombre: string; cuando: string; titulo: string;
};

export function rango(periodo?: string, desde?: string, hasta?: string, hoy = dateKey()): Rango {
  const p: Periodo = PERIODOS.some(([k]) => k === periodo) ? (periodo as Periodo) : "mes";
  const inicioMes = `${hoy.slice(0, 7)}-01`;
  const lunes = addDays(hoy, -((new Date(`${hoy}T12:00:00Z`).getUTCDay() + 6) % 7));
  const ayer = addDays(hoy, -1);
  const valida = (d: string | undefined, si: string) => (d && isDateKey(d) && d >= "2000-01-01" ? (d > hoy ? hoy : d) : si);
  let [de, a] = { hoy: [hoy, hoy], ayer: [ayer, ayer], semana: [lunes, hoy], mes: [inicioMes, hoy], fechas: [valida(desde, inicioMes), valida(hasta, hoy)] }[p];
  if (de > a) [de, a] = [a, de];

  let antes: [string, string];
  let contra: string;
  if (p === "hoy") {
    antes = [ayer, ayer];
    contra = "que ayer (día completo)";
  } else if (p === "semana") {
    antes = [addDays(de, -7), addDays(a, -7)];
    contra = `que en los mismos días de la semana pasada (${tramo(...antes)})`;
  } else if (de.endsWith("-01") && de.slice(0, 7) === a.slice(0, 7)) {
    const fin = addDays(de, -1); // último día del mes anterior
    const entero = addDays(a, 1).endsWith("-01") && p !== "mes";
    antes = [`${fin.slice(0, 7)}-01`, entero ? fin : `${fin.slice(0, 8)}${String(Math.min(Number(a.slice(8)), Number(fin.slice(8)))).padStart(2, "0")}`];
    contra = entero ? `que el mes anterior (${tramo(...antes)})` : `que en los mismos días del mes pasado (${tramo(...antes)})`;
  } else {
    const n = dias(de, a) + 1;
    antes = [addDays(de, -n), addDays(de, -1)];
    contra = n === 1 ? "que el día anterior" : `que en los ${n} días anteriores (${tramo(...antes)})`;
  }
  return {
    periodo: p, desde: de, hasta: a, antes, contra,
    corto: p === "hoy" ? "que ayer" : p === "semana" ? "que la semana pasada" : p === "mes" ? `que del ${tramo(...antes)}` : "que antes",
    nombre: { hoy: "Hoy", ayer: "Ayer", semana: "Esta semana", mes: "Este mes", fechas: de === a ? "Ese día" : "En esas fechas" }[p],
    cuando: { hoy: "hoy", ayer: "ayer", semana: "esta semana", mes: "este mes", fechas: "en esas fechas" }[p],
    titulo: `${de === a ? "El" : "Del"} ${tramo(de, a)} de ${a.slice(0, 4)}`,
  };
}

export type Cobrado = Payment & { cargo: Charge; anuladoEl?: string };
/** `usd` con signo; null: está en Bs. y no hay tasa de su fecha, así que no resta. */
export type Gasto = Expense & { usd: number | null; tasa: string | null };

export async function movimientos(user: User, desde: string, hasta: string) {
  requireAdmin(user);
  const pagos = await paymentsWhere(user, "y.on_date >= $2 and y.on_date <= $3", [desde, hasta]);
  const cargos = new Map((await chargesWhere(user, "c.id = any($2)", [pagos.map((p) => p.charge_id)])).map((c) => [c.id, c]));
  const anulaciones = new Map(
    (await sql<{ target_id: string; created_at: Date }>("select target_id, created_at from voids where clinic_id=$1 and kind='payment' and target_id = any($2)", [
      user.clinicId, pagos.filter((p) => p.voided).map((p) => p.id),
    ])).map((v) => [v.target_id, dateKey(new Date(v.created_at))]),
  );
  const conCargo: Cobrado[] = pagos.map((p) => ({ ...p, cargo: cargos.get(p.charge_id)!, anuladoEl: anulaciones.get(p.id) }));

  const tasas = new Map<string, string | null>();
  const gastos: Gasto[] = [];
  for (const e of await expensesBetween(user, desde, addDays(hasta, 1))) {
    let tasa = e.rate;
    if (e.currency === "VES" && !tasa) {
      if (!tasas.has(e.on_date)) tasas.set(e.on_date, (await rateFor(user, e.on_date))?.rate ?? null);
      tasa = tasas.get(e.on_date)!;
    }
    const valor = e.currency === "USD" ? e.amount_cents : tasa ? usdFromBs(e.amount_cents, tasa) : null;
    gastos.push({ ...e, tasa, usd: valor === null ? null : signo(e) * valor });
  }
  return {
    pagos: conCargo.filter((p) => !p.voided),
    anulados: conCargo.filter((p) => p.voided),
    gastos: gastos.filter((e) => !e.voided),
    gastosAnulados: gastos.filter((e) => e.voided),
  };
}
type Movimientos = Awaited<ReturnType<typeof movimientos>>;

const signo = (e: Expense) => (e.doc_type === "nota_credito" ? -1 : 1);
const suma = <T>(lista: T[], valor: (x: T) => number) => lista.reduce((t, x) => t + valor(x), 0);

export function totales({ pagos, gastos }: Pick<Movimientos, "pagos" | "gastos">) {
  const entro = suma(pagos, (p) => p.usd_cents);
  const gasto = suma(gastos, (e) => e.usd ?? 0);
  return {
    entro,
    enUsd: suma(pagos.filter((p) => p.currency === "USD"), (p) => p.amount_cents),
    enBs: suma(pagos.filter((p) => p.currency === "VES"), (p) => p.amount_cents),
    bsEnUsd: suma(pagos.filter((p) => p.currency === "VES"), (p) => p.usd_cents),
    gasto,
    gastoUsd: suma(gastos.filter((e) => e.currency === "USD"), (e) => e.usd ?? 0),
    gastoBs: suma(gastos.filter((e) => e.currency === "VES"), (e) => signo(e) * e.amount_cents),
    sinTasa: gastos.filter((e) => e.usd === null).length,
    queda: entro - gasto,
  };
}

export function notaTasas(tasas: string[]): string {
  const orden = tasas.map(Number).sort((a, b) => a - b);
  const [a, b] = [formatRate(String(orden[0])), formatRate(String(orden.at(-1)))];
  return a === b ? `tasa ${a}` : `tasas de ${a} a ${b}`;
}

export type Grupo<T> = { nombre: string; usd: number; items: T[] };
function agrupar<T>(lista: T[], nombre: (x: T) => string, valor: (x: T) => number): Grupo<T>[] {
  const mapa = new Map<string, Grupo<T>>();
  for (const x of lista) {
    const g = mapa.get(nombre(x)) ?? { nombre: nombre(x), usd: 0, items: [] };
    g.usd += valor(x);
    g.items.push(x);
    mapa.set(g.nombre, g);
  }
  return [...mapa.values()].sort((a, b) => b.usd - a.usd);
}
export const nombreMetodo = (p: Payment) => methodOf(p.method)?.label ?? p.method;
export const porMetodo = (pagos: Cobrado[]) => agrupar(pagos, nombreMetodo, (p) => p.usd_cents);
export const porCategoria = (gastos: Gasto[]) => agrupar(gastos, (e) => e.category || "Sin categoría", (e) => e.usd ?? 0).filter((g) => g.usd > 0);

/** El pago no dice a qué línea va: se reparte según el precio de cada una; el último se lleva el resto. */
export function porTratamiento(pagos: Cobrado[]) {
  const partes = pagos.flatMap((p) => {
    let queda = p.usd_cents;
    return p.cargo.items.map((item, i) => {
      const valor = i === p.cargo.items.length - 1 ? queda : Math.round((p.usd_cents * item.usd_cents) / p.cargo.total_usd_cents);
      queda -= valor;
      return { nombre: item.name, valor, paciente: p.cargo.patient_id, pago: p.id };
    });
  });
  return agrupar(partes, (x) => x.nombre, (x) => x.valor);
}

export type Barra = { valor: string; arriba: string; abajo: string; alto: number; titulo: string; detalle: string; marca: boolean; usd: number };

/** Barras por día (por mes si el período pasa de 45 días). Con un solo día se ven los 7 hasta esa fecha. */
export async function barras(user: User, r: Rango, pagos: Cobrado[]): Promise<Barra[]> {
  const unDia = r.desde === r.hasta;
  const mensual = dias(r.desde, r.hasta) > 45;
  const desde = unDia ? addDays(r.hasta, -6) : r.desde;
  const lista = unDia ? (await movimientos(user, desde, r.hasta)).pagos : pagos;
  const huecos = new Map<string, { dia: string; pagos: Cobrado[] }>();
  for (let d = desde; d <= r.hasta; d = addDays(d, 1)) {
    const clave = mensual ? d.slice(0, 7) : d;
    if (!huecos.has(clave)) huecos.set(clave, { dia: d, pagos: [] });
  }
  for (const p of lista) huecos.get(mensual ? p.on_date.slice(0, 7) : p.on_date)?.pagos.push(p);
  const valores = [...huecos.values()].map((h) => ({ ...h, usd: suma(h.pagos, (p) => p.usd_cents) }));
  const max = Math.max(0, ...valores.map((h) => h.usd));
  return valores.map((h) => {
    const titulo = mensual ? fecha(h.dia, { month: "long", year: "numeric" }) : fecha(h.dia, { weekday: "long", day: "numeric", month: "long" });
    return {
      usd: h.usd,
      titulo,
      valor: h.usd ? usd(h.usd).replace("USD ", "") : "",
      arriba: mensual ? fecha(h.dia, { month: "short" }) : String(Number(h.dia.slice(8))),
      abajo: mensual ? h.dia.slice(0, 4) : fecha(h.dia, { weekday: "short" }),
      alto: h.usd ? Math.max(2, Math.round((100 * h.usd) / max)) : 0,
      detalle: h.usd ? `${usd(h.usd)} en ${plural(h.pagos.length, "pago")}. ${porMetodo(h.pagos).map((g) => `${g.nombre}: ${usd(g.usd)}`).join(" · ")}` : "sin cobros",
      marca: unDia && h.dia === r.hasta,
    };
  });
}

export type Deudor = { id: string; nombre: string; usd: number; desde: string; dias: number };

/** A hoy, sin importar el período: cobros vigentes con saldo, por paciente. */
export async function deudores(user: User, hoy = dateKey()): Promise<Deudor[]> {
  requireAdmin(user);
  const con = (await chargesWhere(user, "true", [])).filter((c) => balanceOf(c) > 0);
  return agrupar(con, (c) => c.patient_id, balanceOf).map((g) => {
    const desde = g.items.map((c) => c.on_date).sort()[0];
    return { id: g.nombre, nombre: g.items[0].patient_name, usd: g.usd, desde, dias: dias(desde, hoy) };
  });
}

/** Cobrado según quién atendió. Vacío con un solo médico. */
export async function porMedico(user: User, pagos: Cobrado[]) {
  const todos = await medicos(user);
  if (!hayVarios(todos)) return [];
  return agrupar(pagos, (p) => todos.find((m) => m.id === (p.cargo.doctor_id ?? ""))?.nombre ?? "", (p) => p.usd_cents);
}

export async function hojas(user: User, r: Rango): Promise<Sheet[]> {
  const m = await movimientos(user, r.desde, r.hasta);
  const t = totales(m);
  const todos = await medicos(user);
  const varios = hayVarios(todos);
  const money = (cents: number): Cell => ({ money: cents });
  const tasa = (v: string | null): Cell => (v ? { rate: v } : "");
  return [
    {
      name: "Resumen",
      header: ["Concepto", "Valor"],
      rows: [
        ["Consultorio", user.clinicName],
        ["Desde", formatDate(r.desde)],
        ["Hasta", formatDate(r.hasta)],
        ["Entró (USD)", money(t.entro)],
        ["Recibido en dólares (USD)", money(t.enUsd)],
        ["Recibido en bolívares (Bs.)", money(t.enBs)],
        ["Gastó (USD)", money(t.gasto)],
        ["Le quedó (USD)", money(t.queda)],
        ...(t.sinTasa ? [["Gastos en Bs. sin tasa, no restados", t.sinTasa] as Cell[]] : []),
      ],
    },
    {
      name: "Cobros",
      header: ["Fecha", "Paciente", "Tratamiento", "Forma de pago", "Moneda", "Recibido", "Tasa", "En USD", ...(varios ? ["Atendido por"] : [])],
      rows: m.pagos.map((p): Cell[] => [
        formatDate(p.on_date), p.cargo.patient_name, p.cargo.items.map((i) => i.name).join(", "), nombreMetodo(p), p.currency === "USD" ? "USD" : "Bs.",
        money(p.amount_cents), tasa(p.rate), money(p.usd_cents), ...(varios ? [todos.find((x) => x.id === (p.cargo.doctor_id ?? ""))?.nombre ?? ""] : []),
      ]),
    },
    {
      name: "Gastos",
      header: ["Fecha", "Proveedor", "Categoría", "Moneda", "Monto", "Tasa", "En USD"],
      rows: m.gastos.map((e): Cell[] => [
        formatDate(e.on_date), e.supplier_name, e.category, e.currency === "USD" ? "USD" : "Bs.", money(signo(e) * e.amount_cents), tasa(e.tasa),
        e.usd === null ? "sin tasa" : money(e.usd),
      ]),
    },
  ];
}
