"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { usePathname } from "next/navigation";

type Mensaje = { id: string; de: "usuario" | "ayuda"; texto: string; sugerir?: boolean };
type Categoria = "uso" | "error" | "whatsapp" | "agenda" | "facturacion" | "otro";
type Datos = Record<string, unknown>;

export const CLAVE_AYUDA = "citadent-ayuda";

const CATEGORIAS: { id: Categoria; label: string }[] = [
  { id: "uso", label: "Cómo se usa" },
  { id: "error", label: "Algo falla" },
  { id: "whatsapp", label: "WhatsApp" },
  { id: "agenda", label: "Agenda" },
  { id: "facturacion", label: "Cobros" },
  { id: "otro", label: "Otro" },
];

const BIENVENIDA: Mensaje = { id: "bienvenida", de: "ayuda", texto: "Hola, soy la ayuda de Citadent. Cuéntame qué necesitas…" };
const MAX_TEXTO = 1000;
const MIN_RESUMEN = 5;
const MSG_LIMITE = "Espera un momento antes de seguir.";
const MSG_RED = "No se pudo enviar. Revisa tu conexión.";
const MSG_SESION = "Tu sesión ha caducado. Recarga la página para seguir.";
const MSG_GENERICO = "No se pudo completar la acción. Inténtalo de nuevo.";

function nuevoId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Lee lo guardado en sessionStorage; cualquier dato raro se ignora. */
function leerGuardado(): { chatId: string | null; mensajes: Mensaje[] } | null {
  try {
    const crudo = sessionStorage.getItem(CLAVE_AYUDA);
    if (!crudo) return null;
    const v = JSON.parse(crudo) as { chatId?: unknown; mensajes?: unknown };
    if (!Array.isArray(v.mensajes)) return null;
    const mensajes = v.mensajes.filter(
      (m: Partial<Mensaje>): m is Mensaje =>
        typeof m?.id === "string" && typeof m.texto === "string" && (m.de === "usuario" || m.de === "ayuda"),
    );
    return { chatId: typeof v.chatId === "string" ? v.chatId : null, mensajes };
  } catch {
    return null;
  }
}

function guardar(chatId: string | null, mensajes: Mensaje[]) {
  try {
    sessionStorage.setItem(CLAVE_AYUDA, JSON.stringify({ chatId, mensajes }));
  } catch {
    // Almacenamiento bloqueado: la conversación dura solo esta vista.
  }
}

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

/**
 * Ayuda flotante de la zona autenticada. Solo muestra texto (sin HTML): las respuestas
 * vienen del servidor y se pintan como texto. Se oculta en /citas/nueva para no tapar el formulario.
 */
export default function SupportChat() {
  const path = usePathname() ?? "";
  const tituloId = useId();
  const panelId = useId();
  const [abierto, setAbierto] = useState(false);
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [cargado, setCargado] = useState(false);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState("");
  const [modo, setModo] = useState<"chat" | "persona">("chat");
  const [categoria, setCategoria] = useState<Categoria>("otro");
  const [detalle, setDetalle] = useState("");
  const [ticketEnviando, setTicketEnviando] = useState(false);
  const botonRef = useRef<HTMLButtonElement>(null);
  const campoRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const previo = leerGuardado();
    if (previo) {
      setChatId(previo.chatId);
      setMensajes(previo.mensajes);
    }
    setCargado(true);
  }, []);

  useEffect(() => {
    if (cargado) guardar(chatId, mensajes);
  }, [cargado, chatId, mensajes]);

  useEffect(() => {
    if (abierto && modo === "chat") campoRef.current?.focus();
  }, [abierto, modo]);

  if (path.startsWith("/citas/nueva")) return null;

  function cerrar() {
    setAbierto(false);
    botonRef.current?.focus();
  }

  function abrirPersona() {
    const ultimo = [...mensajes].reverse().find((m) => m.de === "usuario");
    setDetalle((previo) => (previo.trim() ? previo : (ultimo?.texto ?? "")));
    setError("");
    setModo("persona");
  }

  function volverAlChat() {
    setError("");
    setModo("chat");
  }

  async function enviarMensaje(e?: FormEvent) {
    e?.preventDefault();
    const limpio = texto.trim();
    if (!limpio || enviando) return;
    const idUsuario = nuevoId();
    setError("");
    setEnviando(true);
    setMensajes((prev) => [...prev, { id: idUsuario, de: "usuario", texto: limpio }]);
    setTexto("");

    let res: Response;
    try {
      res = await fetch("/api/soporte/mensaje", POST_OPCIONES(chatId ? { chatId, texto: limpio } : { texto: limpio }));
    } catch {
      setEnviando(false);
      setMensajes((prev) => prev.filter((m) => m.id !== idUsuario));
      setTexto(limpio);
      setError(MSG_RED);
      return;
    }
    const datos = await leerCuerpo(res);
    setEnviando(false);
    const valido = res.ok && typeof datos.respuesta === "string" && typeof datos.chatId === "string";
    if (!valido) {
      setMensajes((prev) => prev.filter((m) => m.id !== idUsuario));
      setTexto(limpio);
      setError(mensajeDeError(res.status, datos));
      return;
    }
    setChatId(datos.chatId as string);
    setMensajes((prev) => [
      ...prev,
      { id: nuevoId(), de: "ayuda", texto: datos.respuesta as string, sugerir: datos.sugerirPersona === true },
    ]);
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

  async function enviarTicket(e: FormEvent) {
    e.preventDefault();
    if (ticketEnviando) return;
    const resumen = detalle.trim();
    if (resumen.length < MIN_RESUMEN) {
      setError(`Cuéntanos con al menos ${MIN_RESUMEN} caracteres qué pasa.`);
      return;
    }
    setError("");
    setTicketEnviando(true);
    const cuerpo = chatId ? { chatId, categoria, resumen } : { categoria, resumen };
    let res: Response;
    try {
      res = await fetch("/api/soporte/ticket", POST_OPCIONES(cuerpo));
    } catch {
      setTicketEnviando(false);
      setError(MSG_RED);
      return;
    }
    const datos = await leerCuerpo(res);
    setTicketEnviando(false);
    if (!res.ok || typeof datos.id !== "string") {
      setError(mensajeDeError(res.status, datos));
      return;
    }
    const corto = datos.id.slice(-6);
    setMensajes((prev) => [
      ...prev,
      {
        id: nuevoId(),
        de: "ayuda",
        texto: `Listo. Recibimos tu solicitud (n.º ${corto}) y te responderán por aquí en cuanto se pueda.`,
      },
    ]);
    setDetalle("");
    setModo("chat");
  }

  return (
    <>
      <button
        ref={botonRef}
        type="button"
        className="support-fab"
        aria-expanded={abierto}
        aria-controls={abierto ? panelId : undefined}
        onClick={() => (abierto ? cerrar() : setAbierto(true))}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.4A8 8 0 1 1 21 12Z" />
        </svg>
        Soporte 24/7
      </button>

      {abierto && (
        <section
          id={panelId}
          role="dialog"
          aria-modal="false"
          aria-labelledby={tituloId}
          className="support-panel"
          onKeyDown={onPanelKeyDown}
        >
          <header className="support-head">
            <h2 id={tituloId}>Soporte 24/7</h2>
            <button type="button" className="button ghost" onClick={cerrar}>
              Cerrar
            </button>
          </header>

          <p className="notice warn support-aviso">
            No escribas nombres ni datos de pacientes. Tapamos cédulas y teléfonos, pero es mejor no ponerlos.
          </p>

          {modo === "chat" && (
            <>
              <ul className="support-list" aria-live="polite">
                {[BIENVENIDA, ...mensajes].map((m) => (
                  <li key={m.id} className="support-item">
                    <div className={`support-msg ${m.de}`}>{m.texto}</div>
                    {m.sugerir && (
                      <button type="button" className="button chip support-sugerir" onClick={abrirPersona}>
                        Hablar con una persona
                      </button>
                    )}
                  </li>
                ))}
              </ul>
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
                  <button type="button" className="button ghost" onClick={abrirPersona}>
                    Hablar con una persona
                  </button>
                  <button type="submit" className="button primary" disabled={enviando || !texto.trim()}>
                    Enviar
                  </button>
                </div>
              </form>
            </>
          )}

          {modo === "persona" && (
            <form className="support-form" onSubmit={enviarTicket}>
              <label>
                Tipo de consulta
                <select value={categoria} onChange={(e) => setCategoria(e.target.value as Categoria)}>
                  {CATEGORIAS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Cuéntanos qué pasa
                <textarea
                  rows={4}
                  maxLength={MAX_TEXTO}
                  value={detalle}
                  onChange={(e) => setDetalle(e.target.value)}
                />
              </label>
              {error && <p className="notice error" role="alert">{error}</p>}
              <div className="support-foot">
                <button type="button" className="button ghost" onClick={volverAlChat}>
                  Volver al chat
                </button>
                <button type="submit" className="button primary" disabled={ticketEnviando}>
                  Enviar a una persona
                </button>
              </div>
            </form>
          )}
        </section>
      )}
    </>
  );
}
