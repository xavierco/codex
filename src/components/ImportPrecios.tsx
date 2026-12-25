"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { GuardarState, guardarPreciosAction, LeerState, leerPreciosAction } from "@/app/price-actions";
import { formatUsd } from "@/lib/money";
import { cuantos, esRef, filasDe, monedaAjena, proponer, Renglon, revisar, Servicio, textosDeMoneda } from "@/lib/precios";
import type { Hoja } from "@/lib/precios-io";

export default function ImportPrecios({ actuales }: { actuales: Servicio[] }) {
  const [leido, leer, leyendo] = useActionState<LeerState, FormData>(leerPreciosAction, {});
  return (
    <div className="stack">
      <form action={leer} className="stack">
        <label>
          Archivo (.xlsx o .csv)
          <input type="file" name="file" accept=".xlsx,.csv" required />
        </label>
        {leido.error && <p className="notice error" role="alert">{leido.error}</p>}
        <button className="button primary" disabled={leyendo}>{leyendo ? "Revisando…" : "Revisar archivo"}</button>
      </form>
      {leido.libro && <Libro key={leido.libro.nonce} hojas={leido.libro.hojas} actuales={actuales} />}
    </div>
  );
}

function Libro({ hojas, actuales }: { hojas: Hoja[]; actuales: Servicio[] }) {
  const [elegida, setElegida] = useState(0);
  const { filas } = hojas[elegida];
  return (
    <section className="stack">
      {hojas.length > 1 && (
        <label>
          Hoja (se propone la primera con datos)
          <select value={elegida} onChange={(e) => setElegida(Number(e.target.value))}>
            {hojas.map((h, i) => <option key={i} value={i}>{h.nombre}</option>)}
          </select>
        </label>
      )}
      {filas
        ? <Revision key={elegida} filas={filas} actuales={actuales} />
        : <p className="notice error" role="alert">Esa hoja tiene demasiadas filas (máximo 2000) o no se puede leer.</p>}
    </section>
  );
}

const letra = (i: number) => (i < 26 ? "" : "A") + String.fromCharCode(65 + (i % 26));

type Celda = string | number;

function Grupo({ titulo, cabecera, filas, abierto = true }: { titulo: string; cabecera: string[]; filas: Celda[][]; abierto?: boolean }) {
  if (!filas.length) return null;
  return (
    <details open={abierto}>
      <summary>{titulo} ({filas.length})</summary>
      <div className="larga">
        <table>
          <thead><tr>{cabecera.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{filas.map((celdas) => <tr key={celdas[0]}>{celdas.map((c, i) => <td key={i}>{c}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </details>
  );
}

function Revision({ filas, actuales }: { filas: Renglon[]; actuales: Servicio[] }) {
  const [columnas, setColumnas] = useState(() => proponer(filas));
  const [elegidos, setElegidos] = useState<Record<string, number>>({});
  const [enDolares, setEnDolares] = useState(false);
  const [guardado, guardar, guardando] = useActionState<GuardarState, FormData>(guardarPreciosAction, {});

  if (guardado.hecho) {
    return (
      <>
        <p className="notice ok" role="status">{guardado.hecho}</p>
        <Link className="button primary" href="/ajustes#precios">Volver a la lista</Link>
      </>
    );
  }

  const ancho = Math.max(2, ...filas.map((f) => f.cells.length));
  const columnasDeHoja = Array.from({ length: ancho }, (_, i) => i);
  const cabecera = filas[columnas.encabezado]?.cells ?? [];
  const datos = filasDe(filas, columnas);
  const r = revisar(datos, actuales, elegidos);
  const textos = textosDeMoneda(filas, columnas);
  const ajena = monedaAjena(textos);
  const porGuardar = r.nuevos.length + r.cambian.length;
  const repetidas = columnas.nombre === columnas.precio;

  return (
    <>
      <h2>Columnas</h2>
      <div className="row">
        {(["nombre", "precio"] as const).map((campo) => (
          // Base ancha: en el teléfono van una debajo de otra y el nombre de la columna se lee entero.
          <label key={campo} style={{ flexBasis: 220 }}>
            {campo === "nombre" ? "Columna del tratamiento" : "Columna del precio"}
            <select value={columnas[campo]} onChange={(e) => { setColumnas({ ...columnas, [campo]: Number(e.target.value) }); setElegidos({}); }}>
              {columnasDeHoja.map((i) => <option key={i} value={i}>{letra(i)}{cabecera[i] ? ` · ${cabecera[i]}` : ""}</option>)}
            </select>
          </label>
        ))}
      </div>
      {esRef(cabecera[columnas.precio] ?? "") && (
        <p className="notice" role="status">La columna «{cabecera[columnas.precio]}» se toma como precio en dólares. Si en su archivo es el código del producto, elija otra.</p>
      )}
      <p className="muted small">
        {columnas.encabezado < 0 ? "No encontré fila de encabezados: se leen todas las filas." : `Encabezados en la fila ${filas[columnas.encabezado].line}.`} Primeras filas:
      </p>
      <div style={{ overflowX: "auto" }}>
        <table>
          <thead><tr><th>Fila</th>{columnasDeHoja.map((i) => <th key={i}>{letra(i)}</th>)}</tr></thead>
          <tbody>
            {filas.slice(0, Math.max(6, columnas.encabezado + 4)).map((f) => (
              <tr key={f.line}><td>{f.line}</td>{columnasDeHoja.map((i) => <td key={i}>{f.cells[i]}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>

      {repetidas ? <p className="notice error" role="alert">Elija dos columnas distintas.</p> : (
        <>
          <h2>Vista previa</h2>
          <p>Nuevos: {r.nuevos.length} · Cambian de precio: {r.cambian.length} · Iguales: {r.iguales.length} · Con error: {r.errores.length}</p>
          {ajena && (
            <div className="notice error" role="alert">
              <p>El archivo trae bolívares, pesos u otra moneda (en el texto o en el formato de las celdas). La lista de precios es en dólares (USD) y no se convierte nada.</p>
              <label className="check"><input type="checkbox" checked={enDolares} onChange={(e) => setEnDolares(e.target.checked)} /> Las cifras que voy a guardar están en dólares</label>
            </div>
          )}
          {r.dudosas.length > 0 && (
            <div className="stack">
              <h3>Cifras por confirmar ({r.sinConfirmar})</h3>
              <p className="muted small">Pueden leerse de dos maneras. Las que no confirmes no se guardan.</p>
              <div className="stack larga">
                {r.dudosas.map((d) => (
                  <label key={d.line}>
                    Fila {d.line} · {d.nombre} · «{d.texto}»
                    <select value={d.elegido ?? ""} onChange={(e) => setElegidos({ ...elegidos, [d.line]: Number(e.target.value) })}>
                      <option value="">¿Cuánto es?</option>
                      {d.opciones.map((c) => <option key={c} value={c}>{formatUsd(c)}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            </div>
          )}
          {r.repetidos.length > 0 && (
            <div className="notice larga" role="status">
              {r.repetidos.map((x) => <p key={x.line}>«{x.nombre}» está repetido: la fila {x.line} no se usa, vale la fila {x.usada}.</p>)}
            </div>
          )}
          <Grupo titulo="Con error, no se guardan" cabecera={["Fila", "Tratamiento", "Motivo"]} filas={r.errores.map((x) => [x.line, x.nombre, x.motivo])} />
          <Grupo titulo="Cambian de precio" cabecera={["Fila", "Tratamiento", "Antes → después"]} filas={r.cambian.map((x) => [x.line, x.nombre, `${formatUsd(x.antes)} → ${formatUsd(x.cents)}`])} />
          <Grupo titulo="Nuevos" cabecera={["Fila", "Tratamiento", "Precio"]} filas={r.nuevos.map((x) => [x.line, x.nombre, formatUsd(x.cents)])} />
          <Grupo titulo="Iguales" abierto={false} cabecera={["Fila", "Tratamiento", "Precio"]} filas={r.iguales.map((x) => [x.line, x.nombre, formatUsd(x.cents)])} />

          <form action={guardar} className="stack">
            <input type="hidden" name="datos" value={JSON.stringify({ filas: datos, elegidos, textos, enDolares })} />
            {guardado.error && <p className="notice error" role="alert">{guardado.error}</p>}
            {r.sinConfirmar > 0 && <p className="notice" role="status">Hay {cuantos(r.sinConfirmar, "cifra sin confirmar que no se guardará", "cifras sin confirmar que no se guardarán")}.</p>}
            <button className="button primary" disabled={guardando || !porGuardar || (ajena && !enDolares)}>
              {guardando ? "Guardando…" : `Guardar ${cuantos(porGuardar, "precio", "precios")}`}
            </button>
          </form>
        </>
      )}
    </>
  );
}
