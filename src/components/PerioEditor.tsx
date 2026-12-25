"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { cerrarPerioAction, descartarPerioAction, guardarPerioAction } from "@/app/perio-actions";
import MedicoSelect from "@/components/MedicoSelect";
import type { Medico } from "@/lib/doctors";
import { esVersionVieja } from "@/components/VersionNueva";
import {
  ALL, aplicar, cal, Cambio, Cara, Datos, describir, Examen, examen, faceName, Flag, FLAGS, fmt, furcations, isUpper, LOWER,
  margenVisto, METRICAS, mostrar, nombreSitio, paso, Prefs, recorrido, resumen, ROMAN, screenSites, sev, SITE, Sitio, tendencia, UPPER, Valor,
} from "@/lib/perio";
import { bloque, unDiente } from "@/lib/perio-dibujo";

const AVISO = "En prueba: valida los resultados con tu criterio clínico.";
const DIA = 86_400_000;
const ESPERAS = [2000, 5000, 10000, 30000];

/* ---------- Guardado del borrador ----------
   Se envían cambios sueltos («clave = valor»), que se pueden repetir sin daño. Lo no confirmado queda también en este
   equipo hasta 24 h, para no perderlo si se cae la conexión o se cierra la pestaña. */
type Pendientes = Map<string, { v: Valor; at: number }>;
type Estado = "guardado" | "guardando" | "sin-red" | "error";

function useGuardado(patientId: string, examId: string, inicial: { datos: Datos; version: number }, cerrada: boolean, avisar: (m: string) => void) {
  const router = useRouter();
  const base = useRef(inicial.datos);
  const version = useRef(inicial.version);
  const pend = useRef<Pendientes>(new Map());
  const actual = useRef(inicial.datos);
  const reloj = useRef(0);
  const intentos = useRef(0);
  const vuelo = useRef<Promise<void> | null>(null);
  const [datos, setDatos] = useState(inicial.datos);
  const [estado, setEstado] = useState<Estado>("guardado");
  const [sinGuardar, setSinGuardar] = useState(0);
  const [perdidos, setPerdidos] = useState<Cambio[]>([]);
  const almacen = `citadent:perio:${examId}`;

  const pintar = () => {
    actual.current = aplicar(base.current, [...pend.current].map(([k, e]): Cambio => [k, e.v]));
    setDatos(actual.current);
    setSinGuardar(pend.current.size);
  };
  const enEquipo = (quitar: [string, { at: number }][] = []) => {
    try {
      const s = JSON.parse(localStorage.getItem(almacen) ?? "{}") as Record<string, [Valor, number]>;
      for (const [k, e] of quitar) if (s[k]?.[1] === e.at) delete s[k];
      for (const [k, e] of pend.current) s[k] = [e.v, e.at];
      if (Object.keys(s).length) localStorage.setItem(almacen, JSON.stringify(s));
      else localStorage.removeItem(almacen);
    } catch {}
  };

  function enviar(): Promise<void> {
    if (vuelo.current) return vuelo.current;
    clearTimeout(reloj.current);
    let seguir = true;
    vuelo.current = (async () => {
      const lote = [...pend.current];
      if (lote.length) setEstado("guardando");
      try {
        const r = await guardarPerioAction(patientId, examId, lote.map(([k, e]): Cambio => [k, e.v]));
        if (!r) return void (seguir = false); // sesión vencida: la app ya está yendo al ingreso
        if ("error" in r) {
          seguir = false;
          setEstado("error");
          return avisar(r.error);
        }
        const deOtro = r.version > version.current + (lote.length ? 1 : 0);
        base.current = r.datos;
        version.current = r.version;
        intentos.current = 0;
        for (const [k, e] of lote) if (pend.current.get(k) === e) pend.current.delete(k);
        if (r.cerrada && !cerrada) {
          // Se cerró en otra pantalla: lo que no entró se dice, no se pierde en silencio.
          const fuera = [...lote, ...pend.current].filter(([k, e]) => (r.datos[k] ?? null) !== (e.v === false ? null : e.v)).map(([k, e]): Cambio => [k, e.v]);
          pend.current.clear();
          setPerdidos(fuera);
          avisar("Esta revisión se cerró en otra pantalla.");
          router.refresh();
        }
        enEquipo(lote);
        pintar();
        setEstado("guardado");
        if (deOtro) avisar("Otra pantalla cambió esta revisión; ves las dos cosas juntas.");
      } catch (e) {
        seguir = false;
        if (esVersionVieja(e)) {
          setEstado("error");
          return avisar("Hay una versión nueva de Citadent: pulsa «Actualizar». Lo anotado queda en este equipo y se enviará.");
        }
        setEstado("sin-red");
        reloj.current = window.setTimeout(() => void enviar(), ESPERAS[Math.min(intentos.current++, ESPERAS.length - 1)]);
      }
    })().finally(() => {
      vuelo.current = null;
      if (seguir && pend.current.size) reloj.current = window.setTimeout(() => void enviar(), 300);
    });
    return vuelo.current;
  }

  function cambiar(cambios: Cambio[]) {
    const at = Date.now();
    for (const [k, v] of cambios) pend.current.set(k, { v, at });
    enEquipo();
    pintar();
    setEstado((e) => (e === "sin-red" ? e : "guardando"));
    clearTimeout(reloj.current);
    reloj.current = window.setTimeout(() => void enviar(), 500);
  }

  const ultimo = useRef(enviar);
  ultimo.current = enviar;
  useEffect(() => {
    let viejos: Cambio[] = [];
    try {
      const s = JSON.parse(localStorage.getItem(almacen) ?? "{}") as Record<string, [Valor, number]>;
      viejos = Object.entries(s).filter(([, [, at]]) => at > Date.now() - DIA).map(([k, [v]]): Cambio => [k, v]);
      if (cerrada || !viejos.length) localStorage.removeItem(almacen);
      if (!cerrada) for (const [k, v] of viejos) pend.current.set(k, { v, at: s[k][1] });
    } catch {}
    if (cerrada) {
      setPerdidos(viejos.filter(([k, v]) => (inicial.datos[k] ?? null) !== (v === false ? null : v)));
      return;
    }
    if (viejos.length) {
      pintar();
      avisar(`Se recuperaron ${viejos.length} cambios que no se habían guardado.`);
      void ultimo.current();
    }
    const otra = () => document.visibilityState === "visible" && void ultimo.current();
    const salir = (e: BeforeUnloadEvent) => pend.current.size && e.preventDefault();
    window.addEventListener("online", otra);
    document.addEventListener("visibilitychange", otra);
    window.addEventListener("beforeunload", salir);
    return () => {
      window.removeEventListener("online", otra);
      document.removeEventListener("visibilitychange", otra);
      window.removeEventListener("beforeunload", salir);
      clearTimeout(reloj.current);
      if (pend.current.size) void ultimo.current();
    };
    // Solo al montar esta revisión.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    datos, actual, estado, sinGuardar, perdidos, version, cambiar,
    /** Envía todo lo pendiente; false si no se pudo. */
    async vaciar() {
      for (let k = 0; k < 4 && (pend.current.size || vuelo.current); k++) await enviar();
      return !pend.current.size;
    },
    olvidar() {
      pend.current.clear();
      try {
        localStorage.removeItem(almacen);
      } catch {}
    },
  };
}

/* ---------- Pantalla ---------- */
const ZOOMS: [string, number[]][] = [
  ["18–14", UPPER.slice(0, 5)], ["13–23", UPPER.slice(5, 11)], ["24–28", UPPER.slice(11)],
  ["48–44", LOWER.slice(0, 5)], ["43–33", LOWER.slice(5, 11)], ["34–38", LOWER.slice(11)],
  ["Arcada sup.", UPPER], ["Arcada inf.", LOWER],
];

/** s: teléfono (sin gráfico), m: tablet y portátil (por zonas), w: pantalla ancha (arcadas completas). */
function useAncho() {
  const [ancho, setAncho] = useState<"s" | "m" | "w" | null>(null);
  useEffect(() => {
    const movil = matchMedia("(max-width:699px)"), amplio = matchMedia("(min-width:1300px)");
    const mirar = () => setAncho(movil.matches ? "s" : amplio.matches ? "w" : "m");
    mirar();
    movil.addEventListener("change", mirar);
    amplio.addEventListener("change", mirar);
    return () => {
      movil.removeEventListener("change", mirar);
      amplio.removeEventListener("change", mirar);
    };
  }, []);
  return ancho;
}

type Props = {
  patientId: string;
  examId: string;
  inicial: { datos: Datos; version: number };
  cerrada: boolean;
  prefs: Prefs;
  anteriores: { id: string; fecha: string; datos: Datos }[];
  ficha: { paciente: string; consultorio: string; fecha: string; estado: string; alertas: string };
  notas: { id: string; fecha: string; autor: string; body: string }[];
  medicos: Medico[];
  medico: string | null;
};

export default function PerioEditor({ patientId, examId, inicial, cerrada, prefs, anteriores, ficha, notas, medicos, medico }: Props) {
  const router = useRouter();
  const [atendio, setAtendio] = useState(medico ?? "");
  const [aviso, avisar] = useState("");
  const g = useGuardado(patientId, examId, inicial, cerrada, avisar);
  const x = useMemo(() => examen(g.datos), [g.datos]);
  const camino = useMemo(() => recorrido(prefs.orden), [prefs.orden]);
  const ancho = useAncho();
  const [cur, setCur] = useState<Sitio>(() => {
    const ini = examen(inicial.datos);
    const libre = camino.filter((c) => !ini[c.t].missing);
    return libre.find((c) => ini[c.t][c.f][c.i].pd === null) ?? libre[0] ?? camino[0];
  });
  const [campo, setCampo] = useState<"pd" | "gm">("pd");
  const [mas10, setMas10] = useState(false);
  const [coronal, setCoronal] = useState(false);
  const [opciones, setOpciones] = useState(false);
  const [vista, setVista] = useState<"registro" | "comparar" | "imprimir">("registro");
  const [zoom, setZoom] = useState("");
  const [con, setCon] = useState(anteriores[0]?.id ?? "");
  const [cerrando, setCerrando] = useState(false);
  const [error, setError] = useState("");
  const historia = useRef<{ atras: Cambio[]; cur: Sitio; campo: "pd" | "gm" }[]>([]);
  const anotado = useRef<Sitio | null>(null); // el último sitio con número, para marcar «después»
  const tira = useRef<HTMLDivElement>(null);

  const diente = x[cur.t];
  const soloVer = cerrada;
  const zona = ancho === "w" ? null : (ZOOMS.find(([n, ds]) => n === zoom && ds.includes(cur.t)) ?? ZOOMS.find(([n, ds]) => ds.includes(cur.t) && (zoom.startsWith("Arcada") ? n.startsWith("Arcada") : true))!);
  const destino = prefs.sangrado === "despues" && anotado.current ? anotado.current : cur;

  const desarmar = () => { setMas10(false); setCoronal(false); };
  const elegir = (c: Sitio, mensaje?: string) => {
    anotado.current = null;
    desarmar();
    setCur(c);
    avisar(mensaje ?? (soloVer ? "" : `Anotando ${nombreSitio(c)}`));
  };
  const primero = (t: number) => camino.find((c) => c.t === t)!;

  function aplicarCambios(cambios: Cambio[]) {
    historia.current.push({ atras: cambios.map(([k]): Cambio => [k, g.actual.current[k] ?? null]), cur, campo });
    if (historia.current.length > 500) historia.current.shift();
    g.cambiar(cambios);
  }
  function numero(d: number) {
    if (soloVer) return;
    if (diente.missing) return avisar(`${cur.t} está ausente. Quita «Ausente» o elige otro diente.`);
    let v = d + (mas10 ? 10 : 0);
    if (campo === "gm" && coronal) v = -v;
    aplicarCambios([[`${cur.t}.${cur.f}.${cur.i}.${campo}`, v]]);
    anotado.current = cur;
    const sigue = paso(camino, x, cur, 1);
    if (sigue) setCur(sigue);
    desarmar();
    avisar(`${nombreSitio(cur)}: ${campo === "pd" ? `sondaje ${v}` : `margen ${margenVisto(v, prefs)}`} mm. ${sigue ? `Sigue ${nombreSitio(sigue)}` : "Recorrido completo."}`);
  }
  function marca(k: Flag) {
    if (soloVer || x[destino.t].missing) return;
    const v = !x[destino.t][destino.f][destino.i][k];
    aplicarCambios([[`${destino.t}.${destino.f}.${destino.i}.${k}`, v]]);
    avisar(`${nombreSitio(destino)}: ${FLAGS[k]} ${v ? "sí" : "no"}`);
  }
  function deshacer() {
    const u = historia.current.pop();
    if (!u) return avisar("Nada que deshacer.");
    g.cambiar(u.atras);
    anotado.current = null;
    setCur(u.cur);
    setCampo(u.campo);
    desarmar();
    avisar(`Deshecho. Anotando ${nombreSitio(u.cur)}`);
  }
  function mover(d: 1 | -1) {
    const c = paso(camino, x, cur, d);
    if (c) elegir(c);
  }
  function otroDiente(d: 1 | -1) {
    const orden = [...UPPER, ...[...LOWER].reverse()];
    const t = orden[orden.indexOf(cur.t) + d];
    if (t) elegir(primero(t));
  }
  function ausente() {
    aplicarCambios([[`${cur.t}.missing`, !diente.missing]]);
    anotado.current = null;
    if (diente.missing) return avisar(`${cur.t} presente.`);
    const ultimo = camino.filter((c) => c.t === cur.t && c.f === cur.f).pop()!;
    const sigue = paso(camino, x, ultimo, 1);
    if (sigue) setCur(sigue);
    desarmar();
    avisar(`${cur.t} marcado ausente.${sigue ? ` Sigue ${nombreSitio(sigue)}` : ""}`);
  }
  const sinMargen = (["v", "l"] as const).flatMap((f) => [0, 1, 2].filter((i) => diente[f][i].gm === null).map((i) => `${cur.t}.${f}.${i}.gm`));
  const borrar = () => {
    if (soloVer || diente.missing) return;
    aplicarCambios([[`${cur.t}.${cur.f}.${cur.i}.${campo}`, null]]);
    desarmar();
    avisar(`Borrado en ${nombreSitio(cur)}`);
  };
  const cambiarCampo = (f: "pd" | "gm") => {
    setCampo(f);
    setOpciones(false);
    desarmar();
    avisar(f === "pd" ? `Sondaje en ${nombreSitio(cur)}` : `Margen en ${nombreSitio(cur)}: el número es recesión; para margen coronal pulsa antes «coronal».`);
  };

  /* Teclado físico. No se toca lo que se escribe en un campo (chat de soporte, notas). */
  const teclado = useRef<(e: KeyboardEvent) => void>(() => {});
  teclado.current = (e) => {
    if (soloVer || vista !== "registro" || e.altKey || (e.target as Element).closest?.("input, textarea, select, [contenteditable]")) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (k === "z") { e.preventDefault(); deshacer(); }
      return;
    }
    const otras: Record<string, () => void> = {
      "+": () => setMas10((v) => !v), "-": () => campo === "gm" && setCoronal((v) => !v), s: () => marca("b"), u: () => marca("su"), p: () => marca("p"),
      m: () => cambiarCampo(campo === "pd" ? "gm" : "pd"), arrowleft: () => mover(-1), arrowright: () => mover(1), backspace: deshacer,
    };
    if (/^[0-9]$/.test(k)) numero(+k);
    else if (otras[k]) otras[k]();
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => teclado.current(e);
    const imprimir = () => flushSync(() => setVista("imprimir"));
    addEventListener("keydown", tecla);
    addEventListener("beforeprint", imprimir);
    return () => {
      removeEventListener("keydown", tecla);
      removeEventListener("beforeprint", imprimir);
    };
  }, []);

  useEffect(() => {
    const caja = tira.current;
    const boton = caja?.querySelector<HTMLElement>(`[data-tooth="${cur.t}"]`);
    if (caja && boton) caja.scrollLeft = boton.offsetLeft - caja.offsetLeft - caja.clientWidth / 2 + 22;
  }, [cur.t, ancho]);

  async function cerrarRevision() {
    setError("");
    if (!confirm("Al cerrar, la revisión queda congelada y firmada a tu nombre. Las correcciones irán como notas aclaratorias. ¿Cerrar?")) return;
    setCerrando(true);
    try {
      if (!(await g.vaciar())) return setError("Hay cambios sin guardar. Revisa la conexión y vuelve a intentar.");
      const r = await cerrarPerioAction(patientId, examId, g.version.current, medicos.length ? atendio : undefined);
      if (r?.error) return setError(r.error);
      g.olvidar();
      router.refresh();
    } catch (e) {
      setError(esVersionVieja(e) ? "Hay una versión nueva de Citadent: pulsa «Actualizar»." : "No se pudo cerrar. Revisa la conexión.");
    } finally {
      setCerrando(false);
    }
  }
  async function descartar() {
    if (!confirm("¿Descartar este borrador? Se borra lo anotado en esta revisión.")) return;
    g.olvidar();
    const r = await descartarPerioAction(patientId, examId, {});
    if (r?.error) setError(r.error);
  }

  const r = resumen(x);
  const graficos = useMemo(() => {
    if (vista !== "registro" || !ancho || ancho === "s") return "";
    const grupos = zona ? [zona[1]] : [UPPER, LOWER];
    return grupos.map((ds, k) => bloque(ds, `g${k}`, { x, prefs, cursor: cur })).join("");
  }, [vista, ancho, zona, x, prefs, cur]);

  const tocarGrafico = (e: React.MouseEvent | React.KeyboardEvent) => {
    if ("key" in e && e.key !== "Enter" && e.key !== " ") return;
    const el = e.target as Element;
    const hit = el.closest<SVGElement>(".hit"), num = el.closest<SVGElement>("[data-tooth]");
    if (hit) elegir({ t: Number(hit.dataset.t), f: hit.dataset.f as Cara, i: Number(hit.dataset.i) });
    else if (num) elegir(primero(Number(num.dataset.tooth)));
    else return;
    e.preventDefault();
  };

  const opcionesDiente = (
    <>
      <button type="button" aria-pressed={diente.missing} onClick={ausente} disabled={soloVer}>Ausente</button>
      <button type="button" aria-pressed={diente.implant} disabled={soloVer || diente.missing} onClick={() => aplicarCambios([[`${cur.t}.implant`, !diente.implant]])}>Implante</button>
      {!diente.missing && <button type="button" disabled={soloVer} onClick={() => aplicarCambios([[`${cur.t}.mob`, (diente.mob + 1) % 4]])}>Movilidad {diente.mob}</button>}
      {!diente.missing && !diente.implant && furcations(cur.t).map((w) => (
        <button key={w} type="button" disabled={soloVer} onClick={() => aplicarCambios([[`${cur.t}.furc.${w}`, (diente.furc[w] + 1) % 4]])}>Furca {w.toUpperCase()} {ROMAN[diente.furc[w]]}</button>
      ))}
      {!soloVer && !diente.missing && !diente.implant && sinMargen.length > 0 && (
        <button type="button" onClick={() => aplicarCambios(sinMargen.map((k): Cambio => [k, 0]))}>Margen 0 en los no anotados</button>
      )}
    </>
  );

  const estadoGuardado = cerrada ? ficha.estado
    : g.estado === "sin-red" ? `Sin conexión: ${g.sinGuardar} sin guardar; se enviarán solos`
      : g.estado === "error" ? "No se está guardando"
        : g.sinGuardar || g.estado === "guardando" ? "Guardando…" : "Borrador guardado";

  return (
    <div className={`perio${cerrada ? " cerrada" : ""}`}>
      <header className="perio-cabeza no-print">
        <Link className="perio-volver" href={`/pacientes/${patientId}/periodontograma`} aria-label="Volver a las revisiones">‹</Link>
        <div>
          <h1>{ficha.paciente}</h1>
          <p className={g.estado === "sin-red" || g.estado === "error" ? "perio-estado mal" : "perio-estado"} data-estado={cerrada ? "cerrada" : g.estado}>{ficha.fecha} · {estadoGuardado}</p>
        </div>
        <nav aria-label="Vistas">
          {(["registro", "comparar", "imprimir"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={vista === v} onClick={() => { setVista(v); desarmar(); }}>{v === "registro" ? "Registro" : v === "comparar" ? "Comparar" : "Imprimir"}</button>
          ))}
        </nav>
      </header>
      <p className="perio-prueba no-print">{AVISO}</p>
      {ficha.alertas && <p className="notice error perio-alerta no-print"><strong>Atención:</strong> {ficha.alertas}</p>}
      {g.perdidos.length > 0 && (
        <p className="notice error no-print" role="alert">
          No entraron en la revisión cerrada (anótalos como nota si hacen falta): {g.perdidos.map(describir).join("; ")}.
        </p>
      )}
      {error && <p className="notice error no-print" role="alert">{error}</p>}

      {vista === "registro" && (
        <section className="perio-registro no-print">
          <div className="perio-resumen" aria-label="Resumen">
            {METRICAS.map(([nombre, k, unidad]) => (
              <div key={k}><strong>{mostrar(r[k], unidad)}{k === "cal" && r.estimados > 0 ? "*" : ""}</strong><span>{nombre}</span></div>
            ))}
          </div>
          <p className="perio-nota muted small">
            {r.sites} de {r.total} sitios anotados
            {r.estimados > 0 && ` · NI* estimado en ${r.estimados} (margen sin anotar)`}
            {r.implants > 0 && ` · Implantes aparte: ${r.implants} (sitios con sangrado: ${r.implantB})`}
          </p>
          <div className="perio-tira" ref={tira} role="group" aria-label="Dientes">
            {ALL.map((n) => {
              const d = x[n], todos = [...d.v, ...d.l];
              const clase = [d.missing && "miss", !d.missing && todos.every((s) => s.pd !== null) && "done", !d.missing && todos.some((s) => (s.pd ?? 0) >= 6) && "deep"].filter(Boolean).join(" ");
              return <button key={n} type="button" data-tooth={n} className={clase} aria-current={n === cur.t} aria-label={`Diente ${n}${d.missing ? ", ausente" : d.implant ? ", implante" : ""}`} onClick={() => elegir(primero(n))}>{n}</button>;
            })}
          </div>
          {zona && (
            <div className="perio-zonas" role="group" aria-label="Zona visible">
              {ZOOMS.map(([nombre, ds]) => (
                <button key={nombre} type="button" aria-pressed={zona[0] === nombre} onClick={() => { setZoom(nombre); if (!ds.includes(cur.t)) elegir(camino.find((c) => ds.includes(c.t))!); }}>{nombre}</button>
              ))}
            </div>
          )}
          <div className="perio-caja card" onClick={tocarGrafico} onKeyDown={tocarGrafico} dangerouslySetInnerHTML={{ __html: graficos }} />
          <Leyenda prefs={prefs} />
          <div className="perio-panel">
            <div className="perio-diente card">
              <div className="perio-titulo">
                <button type="button" onClick={() => otroDiente(-1)} aria-label="Diente anterior">‹</button>
                <div>
                  <h2>Diente {cur.t}</h2>
                  <span className="muted small">{diente.missing ? "Ausente" : `${faceName(cur.t, cur.f)} · ${SITE[cur.i]}${diente.implant ? " · implante" : ""}`}</span>
                </div>
                <button type="button" onClick={() => otroDiente(1)} aria-label="Diente siguiente">›</button>
              </div>
              <div className="perio-caras">
                {(["v", "l"] as const).map((f) => (
                  <div key={f}>
                    <p>{f === "v" ? "Vestibular" : isUpper(cur.t) ? "Palatino" : "Lingual"}</p>
                    <div className="perio-dibujo" dangerouslySetInnerHTML={{ __html: unDiente(cur.t, f, x, prefs) }} />
                    <div className="perio-sitios">
                      {screenSites(cur.t).map((i) => {
                        const s = diente[f][i], ni = cal(diente, s);
                        return (
                          <button key={i} type="button" className="perio-sitio" disabled={diente.missing} aria-pressed={!diente.missing && cur.f === f && cur.i === i}
                            aria-label={`${faceName(cur.t, f)} ${SITE[i]}: sondaje ${s.pd ?? "sin anotar"}, margen ${s.gm === null ? "sin anotar" : margenVisto(s.gm, prefs)}${s.b ? ", sangrado" : ""}${s.su ? ", supuración" : ""}${s.p ? ", placa" : ""}`}
                            onClick={() => elegir({ t: cur.t, f, i })}>
                            {diente.missing ? <b>–</b> : (
                              <>
                                <small>{SITE[i][0].toUpperCase()} <i>{s.b && <span className="sangra">●</span>}{s.su && <span className="supura">▲</span>}{s.p && <span className="placa">■</span>}</i></small>
                                <b className={`s${s.pd === null ? 0 : sev(s.pd)}`}>{s.pd ?? "–"}</b>
                                <small className={ni?.estimado ? "estimado" : ""}>{ni ? `NI ${fmt(ni.v)}${ni.estimado ? "*" : ""}` : " "}</small>
                                <small>MG {s.gm === null ? "–" : margenVisto(s.gm, prefs)}</small>
                              </>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
              <div className="perio-opciones">{opcionesDiente}</div>
            </div>
            {!soloVer && (
              <div className="perio-teclado">
                <p className="perio-aviso" role="status" aria-live="polite">{aviso || `Anotando ${nombreSitio(cur)}`}</p>
                <div className="perio-modos">
                  <button type="button" aria-pressed={!opciones && campo === "pd"} onClick={() => cambiarCampo("pd")}>Sondaje</button>
                  <button type="button" aria-pressed={!opciones && campo === "gm"} onClick={() => cambiarCampo("gm")}>Margen</button>
                  {(["b", "su", "p"] as const).map((k) => (
                    <button key={k} type="button" className="marca" aria-pressed={!x[destino.t].missing && x[destino.t][destino.f][destino.i][k]} disabled={x[destino.t].missing} onClick={() => marca(k)}>
                      {k === "b" ? "● Sangra" : k === "su" ? "▲ Supura" : "■ Placa"}
                    </button>
                  ))}
                  <button type="button" className="solo-movil" aria-pressed={opciones} onClick={() => setOpciones((v) => !v)}>Diente ⋯</button>
                </div>
                {opciones && <div className="perio-opciones en-teclado">{opcionesDiente}</div>}
                <div className={opciones ? "perio-teclas oculto" : "perio-teclas"}>
                  {[[1, 2, 3], [4, 5, 6], [7, 8, 9]].map((fila, k) => (
                    <div key={k} className="fila">
                      {fila.map((d) => {
                        const v = d + (mas10 ? 10 : 0);
                        return <button key={d} type="button" data-d={d} onClick={() => numero(d)}>{campo === "gm" && coronal ? margenVisto(-v, prefs) : v}</button>;
                      })}
                      {k === 0 && <button type="button" className="aux" onClick={deshacer} disabled={!historia.current.length}>↶ Deshacer</button>}
                      {k === 1 && <button type="button" className="aux" aria-pressed={mas10} onClick={() => setMas10((v) => !v)}>+10</button>}
                      {k === 2 && <button type="button" className="aux" aria-pressed={coronal} disabled={campo !== "gm"} onClick={() => setCoronal((v) => !v)}>{prefs.signo === "positivo" ? "−" : "+"} coronal</button>}
                    </div>
                  ))}
                  <div className="fila">
                    <button type="button" className="aux" onClick={() => mover(-1)} aria-label="Sitio anterior">← Ant.</button>
                    <button type="button" data-d={0} onClick={() => numero(0)}>{mas10 ? 10 : 0}</button>
                    <button type="button" className="aux" onClick={() => mover(1)} aria-label="Sitio siguiente">Sig. →</button>
                    <button type="button" className="aux" onClick={borrar}>Borrar</button>
                  </div>
                </div>
                <p className="perio-atajos">Teclado: 0–9 · + suma 10 · − margen coronal · S sangra · U supura · P placa · M sondaje/margen · ← → sitio · Ctrl+Z deshacer</p>
              </div>
            )}
          </div>
          {!cerrada && (
            <div className="perio-fin actions">
              <MedicoSelect opciones={medicos} actual={atendio} onChange={setAtendio} />
              <button type="button" className="button primary" onClick={cerrarRevision} disabled={cerrando}>{cerrando ? "Cerrando…" : "Cerrar y firmar"}</button>
              <button type="button" className="button ghost" onClick={descartar}>Descartar borrador</button>
            </div>
          )}
        </section>
      )}

      {vista === "comparar" && (
        <Comparar x={x} prefs={prefs} anteriores={anteriores} con={con} setCon={setCon} fecha={ficha.fecha} estrecho={ancho === "s"} amplio={ancho === "w"}
          ir={(c) => { setVista("registro"); elegir(c); }} />
      )}

      {vista === "imprimir" && (
        <section className="perio-imprimir">
          <button type="button" className="button primary no-print" onClick={() => print()}>Imprimir o guardar PDF</button>
          <div className="perio-hoja">
            <h2>Periodontograma · {ficha.paciente}</h2>
            <p className="meta"><span>{ficha.consultorio}</span><span>Fecha: {ficha.fecha}</span><span>{ficha.estado}</span><span>{r.sites} de {r.total} sitios anotados</span></p>
            <p className="meta">{METRICAS.map(([nombre, k, unidad]) => <span key={k}>{nombre}: <b>{mostrar(r[k], unidad)}{k === "cal" && r.estimados > 0 ? "*" : ""}</b></span>)}</p>
            <div dangerouslySetInnerHTML={{ __html: bloque(UPPER, "iu", { x, prefs }) + bloque(LOWER, "il", { x, prefs }) }} />
            <Leyenda prefs={prefs} />
            {notas.map((n) => <p key={n.id} className="small">Nota aclaratoria · {n.fecha} · {n.autor}: {n.body}</p>)}
            <p className="small muted">{AVISO}</p>
          </div>
        </section>
      )}
    </div>
  );
}

function Leyenda({ prefs }: { prefs: Prefs }) {
  const raya = (color: string, ancho: number) => <svg width="22" height="6" aria-hidden="true"><line x1="0" y1="3" x2="22" y2="3" stroke={color} strokeWidth={ancho} /></svg>;
  const [recesion, coronal] = prefs.signo === "positivo" ? ["+", "−"] : ["−", "+"];
  return (
    <div className="perio-leyenda card">
      <span><i className="k4">4</i>4–5 mm</span><span><i className="k6">6</i>6 mm o más</span>
      <span className="sangra">● Sangrado</span><span className="supura">▲ Supuración</span><span className="placa">■ Placa</span>
      <span>{raya("#d6336c", 3)}Margen gingival</span><span>{raya("#1d4ba8", 2)}Fondo de la bolsa</span><span>{raya("#7a5c2e", 2)}Línea amelocementaria · rejilla 1 mm</span>
      <p className="muted">PS: profundidad de sondaje. MG: margen gingival, <b>{recesion} recesión</b> y <b>{coronal} margen coronal</b>. NI (nivel de inserción) = PS + recesión; con <b>*</b> es estimado porque el margen no se anotó.</p>
    </div>
  );
}

function Comparar({ x, prefs, anteriores, con, setCon, fecha, estrecho, amplio, ir }: {
  x: Examen; prefs: Prefs; anteriores: Props["anteriores"]; con: string; setCon: (id: string) => void; fecha: string; estrecho: boolean; amplio: boolean; ir: (c: Sitio) => void;
}) {
  const otra = anteriores.find((a) => a.id === con);
  const antes = useMemo(() => (otra ? examen(otra.datos) : null), [otra]);
  if (!otra || !antes) return <p className="empty no-print">Todavía no hay una revisión cerrada anterior para comparar.</p>;

  const a = resumen(antes), b = resumen(x);
  // Con menos sitios anotados que antes, las cifras totales todavía no se pueden calificar.
  const incompleta = b.sites < a.sites;
  const mejor: { c: Sitio; texto: string }[] = [], peor: typeof mejor = [], perdidos: number[] = [];
  let igual = 0;
  for (const t of ALL) {
    if (x[t].missing) { if (!antes[t].missing) perdidos.push(t); continue; }
    if (antes[t].missing || x[t].implant) continue;
    for (const f of ["v", "l"] as const) for (let i = 0; i < 3; i++) {
      const o = antes[t][f][i], n = x[t][f][i];
      if (o.pd === null || n.pd === null) continue;
      const no = cal(antes[t], o), nn = cal(x[t], n);
      const ni = (c: typeof no) => (c ? fmt(c.v) + (c.estimado ? "*" : "") : "–");
      const item = { c: { t, f, i }, texto: `${t} ${f === "v" ? "V" : isUpper(t) ? "P" : "L"}-${SITE[i][0].toUpperCase()} · PS ${o.pd}→${n.pd} · NI ${ni(no)}→${ni(nn)}` };
      const cambio = tendencia(antes[t], o, x[t], n);
      if (cambio > 0) peor.push(item); else if (cambio < 0) mejor.push(item); else igual++;
    }
  }
  const grupos = amplio ? [UPPER, LOWER] : estrecho ? ZOOMS.slice(0, 6).map(([, ds]) => ds) : [UPPER.slice(0, 8), UPPER.slice(8), LOWER.slice(0, 8), LOWER.slice(8)];
  const lista = (titulo: string, clase: string, items: typeof mejor) => (
    <div className="card">
      <h2 className={clase}>{titulo}: {items.length} {items.length === 1 ? "sitio" : "sitios"}</h2>
      <div className="perio-chips">
        {items.length === 0 && <span className="muted small">Ninguno</span>}
        {items.map((it) => <button key={it.texto} type="button" onClick={() => ir(it.c)}>{it.texto}</button>)}
      </div>
    </div>
  );

  return (
    <section className="perio-comparar stack no-print">
      <label>Comparar con
        <select value={con} onChange={(e) => setCon(e.target.value)}>
          {anteriores.map((v) => <option key={v.id} value={v.id}>Revisión del {v.fecha}</option>)}
        </select>
      </label>
      <div className="card">
        <h2>Antes {otra.fecha} · Ahora {fecha}</h2>
        <table>
          <thead><tr><th></th><th>Antes</th><th>Ahora</th><th>Cambio</th></tr></thead>
          <tbody>
            {METRICAS.map(([nombre, k, unidad]) => {
              const d = a[k] === null || b[k] === null ? null : b[k]! - a[k]!;
              // Un NI con sitios estimados no se califica: parte del cambio puede ser solo que no se anotó el margen.
              const dudoso = k === "cal" && (a.estimados > 0 || b.estimados > 0);
              const chico = d === null || Math.abs(d) < (unidad === " mm" ? 0.05 : 1);
              const sinCalificar = k !== "missing" && (incompleta || dudoso);
              const palabra = k !== "missing" && incompleta ? "faltan sitios" : dudoso ? "estimado" : chico ? "igual" : k === "missing" ? "cambió" : d < 0 ? "▼ mejor" : "▲ peor";
              return <tr key={k}><td>{nombre}</td><td>{mostrar(a[k], unidad)}</td><td><b>{mostrar(b[k], unidad)}</b></td><td className={sinCalificar || chico || k === "missing" ? "" : d! < 0 ? "mejor" : "peor"}>{palabra}</td></tr>;
            })}
          </tbody>
        </table>
        <p className="muted small">Cambio de sitio: 2 mm o más en sondaje, o en inserción si el margen se anotó en las dos. {igual} {igual === 1 ? "sitio" : "sitios"} sin cambio.{incompleta ? ` Esta revisión tiene ${b.sites} sitios anotados y la anterior ${a.sites}.` : ""}{perdidos.length ? ` Dientes perdidos desde entonces: ${perdidos.join(", ")}.` : ""}</p>
      </div>
      <div className="perio-dos">{lista("▼ Mejoraron", "mejor", mejor)}{lista("▲ Empeoraron", "peor", peor)}</div>
      <div className="card">
        <p className="small muted">Línea punteada: revisión anterior.</p>
        <div dangerouslySetInnerHTML={{ __html: grupos.map((ds, k) => bloque(ds, `c${k}`, { x, antes, prefs })).join("") }} />
      </div>
    </section>
  );
}
