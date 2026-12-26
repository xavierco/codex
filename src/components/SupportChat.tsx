"use client";

import MuelaSoporte from "@/components/MuelaSoporte";
import { useRecogido } from "./useRecogido";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { usePathname } from "next/navigation";
import { quiereSoporte } from "@/components/IrASoporte";
import TextoChat from "@/components/TextoChat";
import { bloques, CLAVE_AYUDA, opcionesDe, saludoConsulta, saludoCordial, separadorConsulta } from "@/lib/support/forma";

/** «corte» y «cortesia» marcan una consulta nueva; en ellos el texto es solo la hora. */
type Mensaje = { id: string; de: "usuario" | "ayuda" | "equipo" | "corte" | "cortesia"; texto: string; alAbrir?: true; solicitud?: string; revision?: true; dicho?: string };
type Revision = { texto: string; estado: string; claves: string[]; chatId?: string; actualizar?: true };
type Caso = { numero: string; estado: string; hora: string; abierto: boolean };
type Respuestas = { sinLeer: number; chatId: string | null; mensajes: Mensaje[]; caso: Caso | null };
type Datos = Record<string, unknown>;

/** El código de la última pantalla que falló (lo guarda error.tsx). */
function ultimoError(): string | undefined {
  try {
    return sessionStorage.getItem("citadent:ultimo-error") ?? undefined;
  } catch {
    return undefined;
  }
}
const CADA_MS = 60_000; // cada cuánto se miran las novedades con la pestaña visible
const CADA_MS_ABIERTO = 5_000; // con el panel abierto y una solicitud en curso
const MAX_TEXTO = 1000;
const MSG_LIMITE = "Espera un momento antes de seguir.";
const MSG_RED = "No se pudo enviar. Revisa tu conexión.";
const MSG_SESION = "Tu sesión ha caducado. Recarga la página para seguir.";
const MSG_GENERICO = "No se pudo completar la acción. Inténtalo de nuevo.";
const REVISANDO = "Dame un momento: estoy revisando la plataforma…";
const CADA_REVISION_MS = 5 * 60_000; // al volver a abrir el panel pasado este rato se revisa otra vez
const LENTA_MS = 4_000;

async function pedirRevision(v: string, chatId: string | null): Promise<Revision> {
  const sinRevisar = (texto: string): Revision => ({ texto, estado: "sin_comprobar", claves: [] });
  const antes = Date.now();
  try {
    const res = await fetch("/api/soporte/diagnostico", { ...POST_OPCIONES({ v, ...(chatId ? { chatId } : {}) }), signal: AbortSignal.timeout(20_000) });
    if (res.status === 401) return sinRevisar(MSG_SESION);
    if (res.status === 429) return sinRevisar("Ya revisé varias veces seguidas; espera unos minutos. Cuéntame qué pasa.");
    const datos = (await res.json()) as Revision;
    if (!res.ok || typeof datos.texto !== "string") return sinRevisar("No pude revisar la plataforma ahora. Cuéntame qué pasa.");
    return Date.now() - antes > LENTA_MS ? { ...datos, texto: `Tu conexión está respondiendo lento. ${datos.texto}` } : datos;
  } catch {
    return sinRevisar("No pude conectar con el servidor para revisar. Mira tu conexión a internet.");
  }
}

function nuevoId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** «barra»: en pantallas angostas, plegado mostrando un paso de la última respuesta. */
type Modo = "cerrado" | "abierto" | "barra";
type Guardado = { chatId: string | null; mensajes: Mensaje[]; modo: Modo; paso: { id: string; i: number } };

/** Lee lo guardado en sessionStorage; cualquier dato raro se ignora. */
function leerGuardado(clave: string): Guardado | null {
  try {
    const crudo = sessionStorage.getItem(clave);
    if (!crudo) return null;
    const v = JSON.parse(crudo) as Partial<Record<keyof Guardado, unknown>>;
    if (!Array.isArray(v.mensajes)) return null;
    const mensajes = v.mensajes.filter(
      (m: Partial<Mensaje>): m is Mensaje =>
        typeof m?.id === "string" && typeof m.texto === "string" && ["usuario", "ayuda", "equipo", "corte", "cortesia"].includes(m.de as string),
    );
    const paso = v.paso as Partial<Guardado["paso"]> | undefined;
    return {
      chatId: typeof v.chatId === "string" ? v.chatId : null,
      mensajes,
      modo: v.modo === "abierto" || v.modo === "barra" ? v.modo : "cerrado",
      paso: typeof paso?.id === "string" && Number.isInteger(paso.i) && paso.i! >= 0 ? { id: paso.id, i: paso.i! } : { id: "", i: 0 },
    };
  } catch {
    return null;
  }
}

function guardar(clave: string, datos: Guardado) {
  try {
    sessionStorage.setItem(clave, JSON.stringify(datos));
  } catch {
    // Almacenamiento bloqueado: la conversación dura solo esta vista.
  }
}

/** ¿Está escribiendo (o a punto) en un campo? En el teléfono es cuando sale el teclado. */
const esCampo = (e: unknown) =>
  e instanceof HTMLElement && e.matches("textarea, select, input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=file])");

async function leerCuerpo(res: Response): Promise<Datos> {
  try {
    const json: unknown = await res.json();
    return json && typeof json === "object" ? (json as Datos) : {};
  } catch {
    return {};
  }
}

function mensajeDeError(status: number, datos: Datos): string {
  if (status === 429) return MSG_LIMITE;
  if (status === 401) return MSG_SESION;
  if (typeof datos.error === "string" && datos.error) return datos.error;
  return MSG_GENERICO;
}

const POST_OPCIONES = (cuerpo: unknown): RequestInit => ({
  method: "POST",
  credentials: "same-origin",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(cuerpo),
});

const marca = (de: "corte" | "cortesia"): Mensaje => ({ id: nuevoId(), de, texto: new Date().toISOString() });

/**
 * Ayuda de la zona autenticada, en todas las pantallas. Solo muestra texto (sin HTML): las respuestas
 * vienen del servidor y se pintan como texto. A la IA va la ruta, nunca lo que hay en la pantalla.
 */
/** El historial se guarda por usuario: en la misma pestaña, quien entre después no ve el de otro. */
export default function SupportChat({ usuario, nombre, v }: { usuario: string; nombre: string; v: string }) {
  const clave = `${CLAVE_AYUDA}:${usuario}`;
  const [revision, setRevision] = useState<Revision | null>(null);
  const [revisando, setRevisando] = useState(false);
  const [primero, setPrimero] = useState<string | null>(null); // lo que decía la bienvenida al empezar la conversación: ya no cambia
  const revisadoRef = useRef(0);
  const escritoRef = useRef(false); // algo escrito o pulsado en esta pantalla: se avisa antes de actualizar
  const [sinLeer, setSinLeer] = useState(0);
  const chatRef = useRef<string | null>(null);
  const [caso, setCaso] = useState<Caso | null>(null);
  const path = usePathname() ?? "";
  const tituloId = useId();
  const panelId = useId();
  const [modo, setModo] = useState<Modo>("cerrado");
  const abierto = modo === "abierto";
  const [paso, setPaso] = useState({ id: "", i: 0 });
  const [angosto, setAngosto] = useState(false);
  const [tecleando, setTecleando] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const rutaRef = useRef(path);
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  // El saludo solo se pinta aquí: no va en el historial, ni a la IA, ni a las solicitudes.
  const saludo: Mensaje = { id: "bienvenida", de: "ayuda", texto: `Hola${nombre ? `, ${nombre}` : ""}. ${mensajes.length ? (primero ?? "¿En qué te ayudo?") : (revision?.texto ?? REVISANDO)}` };
  const [chatId, setChatId] = useState<string | null>(null);
  const [cargado, setCargado] = useState(false);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState("");
  const botonRef = useRef<HTMLButtonElement>(null);
  const campoRef = useRef<HTMLTextAreaElement>(null);
  const listaRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const previo = leerGuardado(clave);
    if (previo) {
      setChatId(previo.chatId);
      setMensajes(previo.mensajes);
      setModo(previo.modo);
      setPaso(previo.paso);
      try {
        setPrimero(sessionStorage.getItem(`${clave}:inicio`));
      } catch {}
    }
    setCargado(true);
  }, [clave]);

  useEffect(() => {
    if (cargado) guardar(clave, { chatId, mensajes, modo, paso });
  }, [cargado, clave, chatId, mensajes, modo, paso]);

  useEffect(() => {
    chatRef.current = chatId;
  }, [chatId]);

  // Novedades de soporte: al abrir la app, al abrir el panel, tras escribir y cada tanto con la pestaña visible.
  const atento = abierto && Boolean(caso?.abierto);
  useEffect(() => {
    if (!cargado) return;
    let vivo = true;
    async function consultar() {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/soporte/respuestas", { credentials: "same-origin", cache: "no-store" });
        if (!res.ok) return;
        const datos = (await res.json()) as Respuestas;
        if (!vivo) return;
        setSinLeer(datos.sinLeer);
        setCaso(datos.caso);
        const delEquipo = datos.mensajes.filter((m) => m.de === "equipo");
        if (!datos.chatId || (chatRef.current !== null && delEquipo.length === 0)) return;
        if (chatRef.current === datos.chatId) {
          setMensajes((prev) => {
            const nuevos = delEquipo.filter((m) => !prev.some((p) => p.id === m.id));
            return nuevos.length ? [...prev, ...nuevos] : prev;
          });
        } else if (datos.sinLeer > 0 || chatRef.current === null) {
          // La respuesta es de otra conversación (o esta pestaña está vacía): se muestra aquella.
          chatRef.current = datos.chatId;
          setChatId(datos.chatId);
          setMensajes(datos.mensajes);
        }
      } catch {
        // Sin red: se intenta en la próxima vuelta.
      }
    }
    void consultar();
    const reloj = setInterval(consultar, atento ? CADA_MS_ABIERTO : CADA_MS);
    document.addEventListener("visibilitychange", consultar);
    return () => {
      vivo = false;
      clearInterval(reloj);
      document.removeEventListener("visibilitychange", consultar);
    };
  }, [cargado, abierto, atento, enviando]);

  // Leídas cuando de verdad están a la vista.
  useEffect(() => {
    if (!abierto || sinLeer === 0 || !chatId || !mensajes.some((m) => m.de === "equipo")) return;
    void fetch("/api/soporte/respuestas", POST_OPCIONES({ chatId }))
      .then(async (res) => {
        const datos = await leerCuerpo(res);
        if (res.ok && typeof datos.sinLeer === "number") setSinLeer(datos.sinLeer);
      })
      .catch(() => {});
  }, [abierto, sinLeer, chatId, mensajes]);

  // El botón de un correo trae «#soporte»: se abre el chat, también si antes hubo que ingresar.
  useEffect(() => {
    if (!cargado || !quiereSoporte()) return;
    abrir(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cargado]);

  // Los pasos de la última respuesta, para la barra.
  const ultimo = mensajes.findLast((m) => m.de !== "corte" && m.de !== "cortesia");
  const pasos = ultimo && ultimo.de !== "usuario"
    ? bloques(ultimo.texto).flatMap((b) => ("pasos" in b ? b.pasos.map((texto, j) => ({ n: b.desde + j, texto })) : []))
    : [];
  const actual = paso.id === ultimo?.id ? Math.min(paso.i, pasos.length - 1) : 0;
  const plegable = angosto && pasos.length > 0;
  const barra = modo === "barra" && plegable;
  // Círculo: al escribir en pantalla angosta, y en el periodontograma, donde abajo va su teclado.
  const compacto = !abierto && (path.includes("/periodontograma") || (angosto && tecleando));
  // Con una respuesta sin leer se queda entero.
  const recogido = useRecogido(!abierto && !compacto && !sinLeer, path);

  // El círculo no pisa el campo, «Guardar», el teclado del periodontograma ni la barra de pasos.
  useEffect(() => {
    const boton = botonRef.current;
    if (!compacto || !boton) return;
    let cuadro = 0;
    function colocar(b: HTMLButtonElement) {
      cuadro = 0;
      const campo = esCampo(document.activeElement) ? document.activeElement : null;
      if (tecleando && !campo) return; // acaba de soltar el campo: no se mueve bajo el dedo
      b.style.bottom = b.style.right = "";
      const vista = window.visualViewport;
      const teclado = vista ? window.innerHeight - vista.height - vista.offsetTop : 0;
      if (teclado > 80) b.style.bottom = `${teclado + 8}px`;
      const estorban = [...document.querySelectorAll(".page button:not([type=button]), .perio button, .perio a, .perio-teclado, .perio-panel, .support-barra"), ...(campo ? [campo] : [])]
        .map((e) => e.getBoundingClientRect())
        .filter((r) => r.width && r.height)
        .sort((x, y) => y.top - x.top); // de abajo arriba
      for (const r of estorban) {
        const yo = b.getBoundingClientRect();
        if (yo.right <= r.left - 4 || yo.left >= r.right + 4 || yo.bottom <= r.top - 4 || yo.top >= r.bottom + 4) continue;
        if (r.top - yo.height - 16 > 0) b.style.bottom = `${window.innerHeight - r.top + 8}px`;
        else b.style.right = `${window.innerWidth - r.left + 8}px`; // un panel alto: a su izquierda
      }
    }
    const pedir = () => { cuadro ||= requestAnimationFrame(() => colocar(boton)); };
    pedir();
    const eventos = ["scroll", "resize", "focusin", "click"] as const;
    for (const e of eventos) window.addEventListener(e, pedir, true);
    window.visualViewport?.addEventListener("resize", pedir);
    return () => {
      cancelAnimationFrame(cuadro);
      for (const e of eventos) window.removeEventListener(e, pedir, true);
      window.visualViewport?.removeEventListener("resize", pedir);
      boton.style.bottom = boton.style.right = "";
    };
  }, [compacto, tecleando, path]);

  // Con sitio para acoplarlo al lado (desde 1100px) el panel no tapa nada y no se pliega solo.
  useEffect(() => {
    const media = window.matchMedia("(max-width: 1099px)");
    const medir = () => setAngosto(media.matches);
    medir();
    media.addEventListener("change", medir);
    return () => media.removeEventListener("change", medir);
  }, []);

  // Al cambiar de pantalla o tocar fuera, los pasos se quedan a la vista sin tapar.
  useEffect(() => {
    if (rutaRef.current === path) return;
    rutaRef.current = path;
    setTecleando(esCampo(document.activeElement));
    if (plegable) setModo((m) => (m === "abierto" ? "barra" : m));
  }, [path, plegable]);

  useEffect(() => {
    if (!abierto || !plegable) return;
    function fuera(e: MouseEvent) {
      if (panelRef.current && !e.composedPath().includes(panelRef.current)) setModo("barra");
    }
    document.addEventListener("click", fuera, true);
    return () => document.removeEventListener("click", fuera, true);
  }, [abierto, plegable]);

  useEffect(() => {
    let reloj: ReturnType<typeof setTimeout> | undefined;
    function entra(e: FocusEvent) {
      if (!esCampo(e.target)) return;
      clearTimeout(reloj);
      setTecleando(true);
    }
    // Con retraso: si la barra volviera al instante podría quedar bajo el dedo que va a tocar «Guardar».
    function sale() {
      clearTimeout(reloj);
      reloj = setTimeout(() => setTecleando(esCampo(document.activeElement)), 400);
    }
    document.addEventListener("focusin", entra);
    document.addEventListener("focusout", sale);
    return () => {
      clearTimeout(reloj);
      document.removeEventListener("focusin", entra);
      document.removeEventListener("focusout", sale);
    };
  }, []);

  // Al abrir con historial: si es una consulta nueva, separador y bienvenida corta debajo de lo antiguo (una sola vez).
  const consultaRef = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (!abierto || !chatRef.current) return;
    consultaRef.current = fetch(`/api/soporte/respuestas?chat=${encodeURIComponent(chatRef.current)}`, { credentials: "same-origin", cache: "no-store" })
      .then(async (res) => {
        const datos = res.ok ? await leerCuerpo(res) : {};
        if (!datos.nueva) return;
        const saluda: Mensaje = { ...marca("cortesia"), alAbrir: true, ...(typeof datos.solicitud === "string" ? { solicitud: datos.solicitud } : {}) };
        setMensajes((prev) => (["cortesia", "usuario", undefined].includes(prev.at(-1)?.de) ? prev : [...prev, marca("corte"), saluda]));
      })
      .catch(() => {});
  }, [abierto]);

  /**
   * Autodiagnóstico. El resultado va en la bienvenida (la de la conversación o la de una consulta nueva); con una en
   * curso no se vuelve a saludar y solo se añade si hay una falla que no se había dicho (o si se pidió).
   */
  async function revisar(pedido: boolean) {
    revisadoRef.current = Date.now();
    setRevisando(true);
    setRevision(null);
    const [r] = await Promise.all([pedirRevision(v, chatRef.current), consultaRef.current]);
    setRevisando(false);
    setRevision(r);
    if (r.chatId && !chatRef.current) {
      chatRef.current = r.chatId;
      setChatId(r.chatId);
    }
    const marcaAvisado = `${clave}:avisado`;
    let avisado: string[] = [];
    try {
      avisado = (sessionStorage.getItem(marcaAvisado) ?? "").split(",");
      sessionStorage.setItem(marcaAvisado, r.claves.join(","));
    } catch {}
    const nuevo = r.claves.some((c) => !avisado.includes(c));
    setMensajes((prev) => {
      const ultimo = prev.at(-1);
      if (!ultimo) return prev;
      // Consulta nueva en la que aún no se ha hablado: su saludo es el resultado.
      if (ultimo.de === "cortesia" && ultimo.alAbrir) {
        const sigue = ultimo.solicitud && !r.claves.length ? ` Tu solicitud n.º ${ultimo.solicitud} sigue abierta.` : "";
        return [...prev.slice(0, -1), { ...ultimo, dicho: `Hola${nombre ? `, ${nombre}` : ""}. ${r.texto}${sigue}` }];
      }
      return pedido || nuevo ? [...prev, { id: nuevoId(), de: "ayuda", texto: r.texto, revision: true }] : prev;
    });
  }

  useEffect(() => {
    if (!abierto || !cargado || Date.now() - revisadoRef.current < CADA_REVISION_MS) return;
    void revisar(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto, cargado]);

  useEffect(() => {
    escritoRef.current = false;
    const anotar = (e: Event) => {
      if ((e.target as Element).closest?.(e.type === "click" ? "main button" : "main")) escritoRef.current = true;
    };
    for (const tipo of ["input", "change", "click"]) document.addEventListener(tipo, anotar, true);
    return () => {
      for (const tipo of ["input", "change", "click"]) document.removeEventListener(tipo, anotar, true);
    };
  }, [path]);

  function actualizar() {
    if ((escritoRef.current || texto.trim()) && !window.confirm("Tienes algo escrito sin guardar y se perderá. ¿Actualizar ahora?")) return;
    location.reload();
  }

  // La lista salta al comienzo del último mensaje: en pantallas bajas la respuesta quedaba fuera de la vista.
  useEffect(() => {
    const lista = listaRef.current;
    let ultimo = lista?.lastElementChild as HTMLElement | null | undefined;
    // La cortesía de una consulta nueva se ve junto con lo que le sigue.
    while (ultimo?.previousElementSibling?.matches("[data-marca]")) ultimo = ultimo.previousElementSibling as HTMLElement;
    if (lista && ultimo) lista.scrollTop = ultimo.offsetTop - lista.offsetTop;
  }, [mensajes, abierto]);

  /** `conFoco`: al campo de la pregunta, salvo que la persona esté escribiendo en un formulario. */
  function abrir(conFoco: boolean) {
    const ocupado = esCampo(document.activeElement);
    flushSync(() => setModo("abierto"));
    if (conFoco && !ocupado) campoRef.current?.focus();
  }

  /** Minimiza: la conversación se queda. */
  function cerrar() {
    flushSync(() => setModo("cerrado")); // el botón vuelve a mostrarse antes de darle el foco
    botonRef.current?.focus({ preventScroll: true });
  }

  /** `opcion`: el botón pulsado; lo que hubiera a medio escribir se queda. */
  async function enviarMensaje(e?: FormEvent, opcion?: string) {
    e?.preventDefault();
    const limpio = (opcion ?? texto).trim();
    if (!limpio || enviando) return;
    const idUsuario = nuevoId();
    setError("");
    setEnviando(true);
    if (!mensajes.length && revision) {
      setPrimero(revision.texto);
      try {
        sessionStorage.setItem(`${clave}:inicio`, revision.texto);
      } catch {}
    }
    setMensajes((prev) => [...prev, { id: idUsuario, de: "usuario", texto: limpio }]);
    if (opcion === undefined) setTexto("");

    let res: Response;
    try {
      res = await fetch("/api/soporte/mensaje", POST_OPCIONES({ ...(chatId ? { chatId } : {}), texto: limpio, pantalla: path, codigo: ultimoError(), ...(mensajes.at(-1)?.de === "cortesia" || mensajes.at(-1)?.revision || (!mensajes.length && revision?.estado === "mal") ? { saludado: true } : {}) }));
    } catch {
      setEnviando(false);
      setMensajes((prev) => prev.filter((m) => m.id !== idUsuario));
      if (opcion === undefined) setTexto(limpio);
      setError(MSG_RED);
      return;
    }
    const datos = await leerCuerpo(res);
    setEnviando(false);
    const valido = res.ok && typeof datos.respuesta === "string" && typeof datos.chatId === "string";
    if (!valido) {
      setMensajes((prev) => prev.filter((m) => m.id !== idUsuario));
      if (opcion === undefined) setTexto(limpio);
      setError(mensajeDeError(res.status, datos));
      return;
    }
    setChatId(datos.chatId as string);
    setMensajes((prev) => {
      let lista = prev;
      const i = lista.findIndex((m) => m.id === idUsuario);
      // Va antes de la respuesta, salvo que ya se hubiera puesto al abrir.
      if (datos.nueva && i >= 0 && lista[i - 1]?.de !== "cortesia") lista = [...lista.slice(0, i), marca("corte"), lista[i], ...(datos.conSaludo ? [] : [marca("cortesia")]), ...lista.slice(i + 1)];
      return [...lista, { id: nuevoId(), de: "ayuda", texto: datos.respuesta as string }];
    });
  }

  function onCampoKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void enviarMensaje();
    }
  }

  function onPanelKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (e.key === "Escape") {
      e.stopPropagation();
      cerrar();
    }
  }

  return (
    <>
      <button
        ref={botonRef}
        type="button"
        className={compacto ? "support-fab compacto" : recogido ? "support-fab recogido" : "support-fab"}
        aria-label={compacto ? "Soporte 24/7" : undefined}
        hidden={abierto || (barra && !compacto)}
        aria-expanded={abierto}
        aria-controls={abierto ? panelId : undefined}
        onClick={() => (abierto ? cerrar() : abrir(true))}
      >
        <MuelaSoporte />
        Soporte 24/7
        {sinLeer > 0 && <span className="support-badge" aria-label={`${sinLeer} sin leer`}>{sinLeer}</span>}
      </button>
      {sinLeer > 0 && !abierto && !barra && !compacto && (
        <button type="button" className="support-nuevo" onClick={() => abrir(true)}>
          Novedad en tu solicitud
        </button>
      )}

      {barra && (
        <div className="support-barra" role="region" aria-label="Pasos de la asistente" hidden={tecleando}>
          <button type="button" aria-label="Paso anterior" disabled={actual === 0} onClick={() => setPaso({ id: ultimo!.id, i: actual - 1 })}>‹</button>
          {/* Sin foco en la pregunta: no saca el teclado encima de los pasos. */}
          <button type="button" className="support-barra-texto" aria-expanded={false} onClick={() => abrir(false)}>
            <span>
              <strong>{pasos[actual].n}/{pasos[pasos.length - 1].n}</strong> {pasos[actual].texto}
            </span>
            {sinLeer > 0 && <span className="support-badge" aria-label={`${sinLeer} sin leer`}>{sinLeer}</span>}
          </button>
          <button type="button" aria-label="Paso siguiente" disabled={actual === pasos.length - 1} onClick={() => setPaso({ id: ultimo!.id, i: actual + 1 })}>›</button>
        </div>
      )}

      {abierto && (
        <section
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-modal="false"
          aria-labelledby={tituloId}
          className="support-panel"
          onKeyDown={onPanelKeyDown}
        >
          <header className="support-head">
            <h2 id={tituloId} className="support-titulo"><MuelaSoporte />Soporte 24/7</h2>
            <button type="button" className="button ghost" onClick={cerrar}>
              Cerrar
            </button>
          </header>

          <details className="notice warn support-aviso">
            <summary>Responde una IA. No escribas datos de pacientes. <span className="ver-mas">Ver más</span><span className="ver-menos">Ver menos</span></summary>
            <p>No escribas nombres ni datos de pacientes. Ocultamos cédulas y teléfonos, pero es mejor no ponerlos.</p>
          </details>
          {caso && (
            <p className="support-estado" role="status">
              Solicitud n.º {caso.numero} · <strong>{caso.estado}</strong> · {caso.hora}
            </p>
          )}

            <ul ref={listaRef} className="support-list" aria-live="polite">
              {[saludo, ...mensajes].map((m) =>
                m.de === "corte" ? (
                  <li key={m.id} className="support-corte" data-marca>{separadorConsulta(new Date(m.texto))}</li>
                ) : m.de === "cortesia" ? (
                  <li key={m.id} className="support-item" data-marca>
                    <div className="support-msg ayuda">{m.dicho ? <TextoChat texto={m.dicho} /> : m.alAbrir ? saludoCordial(nombre, new Date(m.texto), m.solicitud) : saludoConsulta(nombre, new Date(m.texto))}</div>
                  </li>
                ) : (
                  <li key={m.id} className="support-item">
                    <div className={`support-msg ${m.de}`}>{m.de === "usuario" ? m.texto : <TextoChat texto={m.texto} />}</div>
                  </li>
                ),
              )}
            </ul>
            {revision?.actualizar && (
              <div className="actions">
                <button type="button" className="button primary" onClick={actualizar}>Actualizar</button>
              </div>
            )}
            {!enviando && ultimo && ultimo.de === "ayuda" && opcionesDe(ultimo.texto).length > 0 && (
              <div className="actions support-opciones">
                {opcionesDe(ultimo.texto).map((o) => (
                  <button key={o} type="button" className="button chip" onClick={() => enviarMensaje(undefined, o)}>{o}</button>
                ))}
              </div>
            )}
            {enviando && <p className="support-status">Escribiendo…</p>}
            {error && <p className="notice error" role="alert">{error}</p>}
            <form className="support-form" onSubmit={enviarMensaje}>
              <label>
                Escribe tu pregunta
                <textarea
                  ref={campoRef}
                  rows={2}
                  maxLength={MAX_TEXTO}
                  value={texto}
                  onChange={(e) => setTexto(e.target.value)}
                  onKeyDown={onCampoKeyDown}
                />
              </label>
              <div className="support-foot">
                <button type="button" className="button ghost support-revisar" disabled={revisando} onClick={() => revisar(true)}>
                  {revisando ? "Revisando…" : "Revisar de nuevo"}
                </button>
                <button type="submit" className="button primary" disabled={enviando || !texto.trim()}>
                  Enviar
                </button>
              </div>
            </form>
        </section>
      )}
    </>
  );
}
