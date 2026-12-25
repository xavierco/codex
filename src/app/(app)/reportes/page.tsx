import Link from "next/link";
import type { ReactNode } from "react";
import BarrasDia from "@/components/BarrasDia";
import PrintButton from "@/components/PrintButton";
import { requirePermiso } from "@/lib/guardas";
import {
  barras, bs, corta, deudores, type Grupo, larga, movimientos, notaTasas, PERIODOS, porCategoria, porMedico, porMetodo, porTratamiento, rango, totales, usd,
} from "@/lib/reportes";
import { dateKey } from "@/lib/time";
import "./reportes.css";

const plural = (n: number, uno: string) => `${n} ${uno}${n === 1 ? "" : "s"}`;

function Horizontales<T>({ titulo, nota, grupos, mas, vacio }: { titulo: string; nota: string; grupos: Grupo<T>[]; mas: (g: Grupo<T>) => ReactNode; vacio: string }) {
  const max = Math.max(1, ...grupos.map((g) => g.usd));
  return (
    <section className="card">
      <h2>{titulo}</h2>
      {grupos.length ? (
        <>
          <p className="muted small">{nota}</p>
          <div className="rep-hbars">
            {grupos.map((g) => (
              <details key={g.nombre}>
                <summary>
                  <span className="t"><span>{g.nombre}</span><span>{usd(g.usd)}</span></span>
                  <span className="track" aria-hidden="true"><i style={{ width: `${Math.max(2, Math.round((100 * g.usd) / max))}%` }} /></span>
                </summary>
                <div className="more">{mas(g)}</div>
              </details>
            ))}
          </div>
        </>
      ) : <p className="rep-vacio">{vacio}</p>}
    </section>
  );
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ periodo?: string; desde?: string; hasta?: string }> }) {
  const user = await requirePermiso("/reportes");
  const q = await searchParams;
  const hoy = dateKey();
  const r = rango(q.periodo, q.desde, q.hasta, hoy);
  const actual = await movimientos(user, r.desde, r.hasta);
  const previo = await movimientos(user, ...r.antes);
  const t = totales(actual);
  const a = totales(previo);
  const hayAntes = previo.pagos.length > 0 || previo.gastos.length > 0;
  const despues = actual.anulados.filter((p) => p.anuladoEl! > r.hasta);
  const dias = await barras(user, r, actual.pagos);
  const mejor = dias.reduce((x, y) => (y.usd > x.usd ? y : x));
  const metodos = porMetodo(actual.pagos);
  const tratamientos = porTratamiento(actual.pagos);
  const top = tratamientos.slice(0, 5);
  const resto = tratamientos.slice(5).reduce((s, g) => s + g.usd, 0);
  const costos = porCategoria(actual.gastos);
  const doctores = await porMedico(user, actual.pagos);
  const deben = await deudores(user, hoy);
  const enBs = actual.pagos.filter((p) => p.currency === "VES");
  const gastoBs = actual.gastos.filter((e) => e.currency === "VES" && e.tasa);
  const unDia = r.desde === r.hasta;
  const mensual = dias.length > 0 && /^\d{4}$/.test(dias[0].abajo);
  const cambio = (ahora: number, antes: number) =>
    hayAntes && <p className="muted small">{ahora === antes ? "Lo mismo" : `${ahora > antes ? "▲" : "▼"} ${usd(Math.abs(ahora - antes))} ${ahora > antes ? "más" : "menos"}`} {r.corto}</p>;

  return (
    <div className="stack rep">
      <div className="split">
        <h1>Reportes</h1>
        <Link className="button primary no-print" href={`/reportes/cierre?dia=${unDia ? r.desde : hoy}`}>Cierre del día</Link>
      </div>
      <p className="solo-print"><strong>{user.clinicName}</strong></p>
      <nav className="rep-periodos no-print" aria-label="Período">
        {PERIODOS.map(([clave, nombre]) => (
          <Link key={clave} className={r.periodo === clave ? "button chip selected" : "button chip"} aria-current={r.periodo === clave ? "page" : undefined} href={`/reportes?periodo=${clave}`}>{nombre}</Link>
        ))}
      </nav>
      {r.periodo === "fechas" && (
        <form className="rep-fechas no-print" action="/reportes" key={`${r.desde}-${r.hasta}`}>
          <input type="hidden" name="periodo" value="fechas" />
          <label>Desde <input type="date" name="desde" defaultValue={r.desde} max={hoy} required /></label>
          <label>Hasta <input type="date" name="hasta" defaultValue={r.hasta} max={hoy} required /></label>
          <button className="button primary">Ver</button>
        </form>
      )}
      <p className="muted small">{r.titulo}</p>

      <div className="hero rep-frase">
        <p className="say">
          {!t.entro && !t.gasto ? `${r.nombre} todavía no hay cobros ni gastos anotados.` : (
            <>
              {r.nombre} {t.entro ? <>entraron <b>{usd(t.entro)}</b></> : "todavía no entró dinero"}.{" "}
              {t.gasto ? <>Gastó <b>{usd(t.gasto)}</b>.</> : "No anotó gastos."}{" "}
              {t.queda >= 0 ? <>Le quedaron <b>{usd(t.queda)}</b>.</> : <>Gastó <b>{usd(-t.queda)}</b> más de lo que entró.</>}
            </>
          )}
        </p>
        <p className="vs">
          {!hayAntes ? "No hay datos anteriores para comparar." : t.queda === a.queda ? `Le quedó lo mismo ${r.contra}.` : `${t.queda > a.queda ? "▲" : "▼"} Le quedaron ${usd(Math.abs(t.queda - a.queda))} ${t.queda > a.queda ? "más" : "menos"} ${r.contra}.`}
        </p>
      </div>

      {despues.length > 0 && (
        <details className="notice warn">
          <summary>{despues.length === 1 ? "Se anuló después 1 pago" : `Se anularon después ${despues.length} pagos`} de este período ({usd(despues.reduce((s, p) => s + p.usd_cents, 0))}). Ya no suma{despues.length === 1 ? "" : "n"}.</summary>
          <ul>
            {despues.map((p) => <li key={p.id}>{corta(p.on_date)} · {p.cargo.patient_name} · {usd(p.usd_cents)} · anulado el {larga(p.anuladoEl!)}: {p.voided}</li>)}
          </ul>
        </details>
      )}
      {t.sinTasa > 0 && <p className="notice warn">{t.sinTasa === 1 ? "1 gasto en Bs. sin tasa, no restado" : `${t.sinTasa} gastos en Bs. sin tasa, no restados`}: no hay tasa guardada de su fecha. Puede escribirla en Caja.</p>}

      <div className="rep-tarjetas">
        <section className="card rep-cifra">
          <h2><i aria-hidden="true">↓</i>Entró</h2>
          <strong>{usd(t.entro)}</strong>
          {cambio(t.entro, a.entro)}
          {t.entro > 0 && <ul><li><span>En dólares</span><span>{usd(t.enUsd)}</span></li><li><span>En bolívares</span><span>{bs(t.enBs)}</span></li></ul>}
          {enBs.length > 0 && <p className="muted small">Esos Bs. eran {usd(t.bsEnUsd)} el día en que entraron ({notaTasas(enBs.map((p) => p.rate))} Bs. por USD).</p>}
        </section>
        <section className="card rep-cifra">
          <h2><i aria-hidden="true">↑</i>Gastó</h2>
          <strong>{usd(t.gasto)}</strong>
          {cambio(t.gasto, a.gasto)}
          {actual.gastos.length > 0 && <ul><li><span>En dólares</span><span>{usd(t.gastoUsd)}</span></li><li><span>En bolívares</span><span>{bs(t.gastoBs)}</span></li></ul>}
          {gastoBs.length > 0 && <p className="muted small">Los gastos en Bs. se pasan a USD con la tasa BCV de su fecha ({notaTasas(gastoBs.map((e) => e.tasa!))}).</p>}
        </section>
        <section className="card rep-cifra">
          <h2><i aria-hidden="true">=</i>Le quedó</h2>
          <strong>{usd(t.queda)}</strong>
          {cambio(t.queda, a.queda)}
          <p className="rep-nota">Es lo cobrado menos los gastos que anotó. Si falta anotar un gasto, este número sale más alto.</p>
        </section>
      </div>

      <div className="rep-graficas">
        <section className="card entera">
          <h2>
            {!t.entro ? `Todavía no hay cobros ${r.cuando}` : unDia ? `${r.nombre} entraron ${usd(t.entro)}`
              : mensual ? `Su mejor mes fue ${mejor.titulo}: ${usd(mejor.usd)}` : `Su mejor día fue el ${mejor.titulo.replace(/ de \p{L}+$/u, "").replace(",", "")}: ${usd(mejor.usd)}`}
          </h2>
          {dias.some((d) => d.usd) ? (
            <>
              <p className="muted small">Lo que entró por {mensual ? "mes" : "día"}, en USD. {unDia && "Se ven los 7 días hasta esa fecha; el rayado es el elegido. "}<span className="no-print">Toque una barra para ver el detalle.</span></p>
              <BarrasDia barras={dias} />
            </>
          ) : <p className="rep-vacio">Cuando registre un cobro, aquí verá lo que entra cada día.</p>}
        </section>
        <Horizontales
          titulo={metodos.length ? `Por ${metodos[0].nombre} le llegó más dinero` : `Todavía no hay pagos ${r.cuando}`} nota="Cómo le pagaron, en USD." grupos={metodos}
          mas={(g) => `${plural(g.items.length, "pago")}${g.items[0].currency === "VES" ? ` · entraron ${bs(g.items.reduce((s, p) => s + p.amount_cents, 0))}` : ""} · ${Math.round((100 * g.usd) / t.entro)} de cada 100 dólares`}
          vacio="Aquí verá si le pagan más en efectivo, Zelle o pago móvil."
        />
        <Horizontales
          titulo={top.length ? `${top[0].nombre}: lo que más dinero trajo` : `Todavía no hay tratamientos cobrados ${r.cuando}`}
          nota={`${top.length === 1 ? "El primero" : `Los ${top.length} primeros`}, en USD cobrados.${resto ? ` Los demás suman ${usd(resto)}.` : ""} Si un cobro tiene varios, cada pago se reparte según su precio.`}
          grupos={top}
          mas={(g) => `${plural(new Set(g.items.map((x) => x.paciente)).size, "paciente")} · ${plural(g.items.length, "pago")}`}
          vacio="Aquí verá sus 5 tratamientos que más dinero traen."
        />
        <Horizontales
          titulo={costos.length ? `En lo que más gastó: ${costos[0].nombre}` : `No hay gastos anotados ${r.cuando}`} nota="En qué gastó, en USD." grupos={costos}
          mas={(g) => g.items.map((e) => <p key={e.id}>{corta(e.on_date)} · {e.supplier_name} · {e.currency === "USD" ? usd(e.amount_cents) : bs(e.amount_cents)}{e.doc_type === "nota_credito" ? " (nota de crédito, resta)" : ""}</p>)}
          vacio="Anote sus gastos en Caja → Gastos y compras para verlos aquí."
        />
        {doctores.length > 0 && (
          <Horizontales
            titulo="Cuánto entró por médico" nota="Según quién atendió en cada cobro, en USD. Los gastos no se separan por médico." grupos={doctores}
            mas={(g) => `${plural(new Set(g.items.map((p) => p.cargo.patient_id)).size, "paciente")} · ${plural(g.items.length, "pago")}`}
            vacio=""
          />
        )}
      </div>

      <section className="card rep-deben">
        {deben.length ? (
          <>
            <div className="split"><h2>Le deben</h2><strong className="big">{usd(deben.reduce((s, d) => s + d.usd, 0))}</strong></div>
            <p className="muted small">A hoy, sin importar el período elegido. Los que más deben:</p>
            {deben.slice(0, 5).map((d) => (
              <div className="deuda" key={d.id}>
                <span className="quien"><strong>{d.nombre}</strong><br /><span className="muted small">Desde el {corta(d.desde)} · {d.dias === 1 ? "1 día" : `${d.dias} días`}</span></span>
                <strong>{usd(d.usd)}</strong>
                <Link className="button no-print" href={`/pacientes/${d.id}`} aria-label={`Ver a ${d.nombre}`}>Ver</Link>
              </div>
            ))}
            {deben.length > 5 && <p className="muted small">Y {plural(deben.length - 5, "paciente")} más, por {usd(deben.slice(5).reduce((s, d) => s + d.usd, 0))}.</p>}
          </>
        ) : (
          <>
            <h2>Nadie le debe</h2>
            <p className="rep-vacio">Cuando un paciente quede con saldo, aparecerá aquí.</p>
          </>
        )}
      </section>

      <div className="actions no-print">
        <a className="button" href={`/api/reportes?periodo=${r.periodo}&desde=${r.desde}&hasta=${r.hasta}`} download>Descargar Excel</a>
        <PrintButton>Descargar PDF</PrintButton>
      </div>
    </div>
  );
}
