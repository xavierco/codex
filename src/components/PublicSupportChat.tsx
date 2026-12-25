"use client";

import { flushSync } from "react-dom";
import Link from "next/link";
import DeviceHint from "@/components/DeviceHint";
import TextoChat from "@/components/TextoChat";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

type Mensaje = { de: "usuario" | "ayuda"; texto: string };

const BIENVENIDA: Mensaje = { de: "ayuda", texto: "¡Hola! 👋 Soy la asistente de Citadent. Te ayudo a entrar a la app o te cuento cómo funciona. ¿Qué necesitas?" };
const MSG_ERROR = "No se pudo enviar. Revisa tu conexión o usa la recuperación de acceso.";

/**
 * Ayuda de ingreso sin sesión. Va en el flujo de la página (no flota) para no tapar el formulario.
 * La conversación vive solo en esta vista y las respuestas se pintan como texto. Los límites los pone el servidor.
 */
export default function PublicSupportChat({ pista = null }: { pista?: string | null }) {
  const tituloId = useId();
  const panelId = useId();
  const [abierto, setAbierto] = useState(false);
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState("");
  const [agotado, setAgotado] = useState(false);
  const botonRef = useRef<HTMLButtonElement>(null);
  const campoRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (abierto) campoRef.current?.focus();
  }, [abierto]);

  function cerrar() {
    flushSync(() => setAbierto(false)); // el botón vuelve a mostrarse antes de darle el foco
    botonRef.current?.focus();
  }

  async function enviar(e?: FormEvent) {
    e?.preventDefault();
    const limpio = texto.trim();
    if (!limpio || enviando || agotado) return;
    setError("");
    setEnviando(true);
    try {
      const res = await fetch("/api/soporte/publico", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ texto: limpio }),
      });
      const datos = (await res.json()) as { respuesta?: unknown; agotado?: unknown; error?: unknown };
      if (!res.ok || typeof datos.respuesta !== "string") {
        setError(typeof datos.error === "string" ? datos.error : MSG_ERROR);
      } else {
        const respuesta = datos.respuesta;
        setMensajes((prev) => [...prev, { de: "usuario", texto: limpio }, { de: "ayuda", texto: respuesta }]);
        setAgotado(datos.agotado === true);
        setTexto("");
      }
    } catch {
      setError(MSG_ERROR);
    }
    setEnviando(false);
  }

  function onCampoKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void enviar();
    }
  }

  return (
    <div className="support-publico">
      <button
        ref={botonRef}
        type="button"
        className="support-fab"
        hidden={abierto}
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
          onKeyDown={(e) => e.key === "Escape" && cerrar()}
        >
          <header className="support-head">
            <h2 id={tituloId}>Soporte 24/7</h2>
            <button type="button" className="button ghost" onClick={cerrar}>
              Cerrar
            </button>
          </header>
          <p className="notice warn support-aviso">Responde una IA. No escribas contraseñas ni datos de pacientes.</p>
          {pista && <DeviceHint texto={pista} />}
          <ul className="support-list" aria-live="polite">
            {[BIENVENIDA, ...mensajes].map((m, i) => (
              <li key={i} className="support-item">
                <div className={`support-msg ${m.de}`}>{m.de === "usuario" ? m.texto : <TextoChat texto={m.texto} />}</div>
              </li>
            ))}
          </ul>
          {enviando && <p className="support-status">Escribiendo…</p>}
          {error && <p className="notice error" role="alert">{error}</p>}
          {agotado ? (
            <Link href="/recuperar" className="button primary">
              Ir a recuperar el acceso
            </Link>
          ) : (
            <form className="support-form" onSubmit={enviar}>
              <label>
                Escribe tu pregunta
                <textarea ref={campoRef} rows={2} maxLength={500} value={texto} onChange={(e) => setTexto(e.target.value)} onKeyDown={onCampoKeyDown} />
              </label>
              <div className="support-foot">
                <Link href="/recuperar">Recuperar el acceso</Link>
                <button type="submit" className="button primary" disabled={enviando || !texto.trim()}>
                  Enviar
                </button>
              </div>
            </form>
          )}
        </section>
      )}
    </div>
  );
}
