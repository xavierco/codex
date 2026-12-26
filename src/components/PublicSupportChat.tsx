"use client";

import MuelaSoporte from "@/components/MuelaSoporte";
import { usePathname } from "next/navigation";
import { useRecogido } from "./useRecogido";
import { flushSync } from "react-dom";
import Link from "next/link";
import DeviceHint from "@/components/DeviceHint";
import TextoChat from "@/components/TextoChat";
import { redactPublico } from "@/lib/support/redact";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

type Mensaje = { de: "usuario" | "ayuda"; texto: string };

const REVISANDO = "Hola. Dame un momento: estoy revisando la plataforma…";
const MSG_ERROR = "No se pudo enviar. Revisa tu conexión o usa la recuperación de acceso.";
const AVISO_TAPADO = "Tapé un dato por tu seguridad. No escribas códigos ni contraseñas aquí: van solo en su casilla del formulario.";
/** En pantallas así el panel tapa el formulario y el teclado ocupa media pantalla. */
const angosto = () => window.matchMedia("(max-width: 799px)").matches;

/** Lo que sale del chat: códigos, contraseñas y datos personales se tapan ya en el navegador. */
export function prepararPregunta(escrito: string): { texto: string; tapado: boolean } {
  const limpio = escrito.trim();
  const texto = redactPublico(limpio).slice(0, 500);
  return { texto, tapado: texto !== limpio };
}

type Props = { pista?: string | null; guia?: { titulo: string; respuesta: string }[]; contacto: string };

/**
 * Ayuda sin sesión, flotante. No lee los formularios de la página. La conversación vive solo en memoria, en el
 * layout de las páginas públicas; las respuestas se pintan como texto. Los límites los pone el servidor.
 */
export default function PublicSupportChat({ pista = null, guia = [], contacto }: Props) {
  const tituloId = useId();
  const panelId = useId();
  const [abierto, setAbierto] = useState(false);
  const recogido = useRecogido(!abierto, usePathname());
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState("");
  const [agotado, setAgotado] = useState(false);
  const [bienvenida, setBienvenida] = useState(REVISANDO);
  const revisado = useRef(false);
  const [tapado, setTapado] = useState(false);
  const botonRef = useRef<HTMLButtonElement>(null);
  const campoRef = useRef<HTMLTextAreaElement>(null);
  const listaRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!abierto) return;
    if (!angosto()) campoRef.current?.focus(); // en el teléfono no saca el teclado solo
    // En el teléfono, al ir a llenar un campo de la página el panel se quita de en medio.
    function alCampo(e: FocusEvent) {
      if (angosto() && e.target instanceof HTMLElement && e.target.matches(".page input:not([type=checkbox]), .page textarea, .page select")) setAbierto(false);
    }
    document.addEventListener("focusin", alCampo);
    return () => document.removeEventListener("focusin", alCampo);
  }, [abierto]);

  // Al abrir por primera vez: revisión general, sin nada del consultorio ni de ningún usuario.
  useEffect(() => {
    if (!abierto || revisado.current) return;
    revisado.current = true;
    fetch("/api/soporte/publico", { cache: "no-store", signal: AbortSignal.timeout(10_000) })
      .then((res) => res.json())
      .then((d: { texto?: unknown }) => setBienvenida(`Hola. ${typeof d.texto === "string" ? d.texto : "¿En qué te ayudo?"}`))
      .catch(() => setBienvenida("Hola. No pude conectar con el servidor: mira tu conexión a internet."));
  }, [abierto]);

  // La lista salta al comienzo del último mensaje.
  useEffect(() => {
    const lista = listaRef.current;
    const ultimo = lista?.lastElementChild as HTMLElement | null | undefined;
    if (lista && ultimo) lista.scrollTop = ultimo.offsetTop - lista.offsetTop;
  }, [mensajes, abierto]);

  function cerrar() {
    flushSync(() => setAbierto(false)); // el botón vuelve a mostrarse antes de darle el foco
    botonRef.current?.focus();
  }

  async function enviar(e?: FormEvent) {
    e?.preventDefault();
    if (!texto.trim() || enviando || agotado) return;
    const seguro = prepararPregunta(texto);
    setTapado(seguro.tapado);
    setError("");
    setEnviando(true);
    try {
      const res = await fetch("/api/soporte/publico", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ texto: seguro.texto }),
      });
      const datos = (await res.json()) as { respuesta?: unknown; agotado?: unknown; error?: unknown };
      if (!res.ok || typeof datos.respuesta !== "string") {
        setError(typeof datos.error === "string" ? datos.error : MSG_ERROR);
      } else {
        const respuesta = datos.respuesta;
        setMensajes((prev) => [...prev, { de: "usuario", texto: seguro.texto }, { de: "ayuda", texto: respuesta }]);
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
        className={recogido ? "support-fab recogido" : "support-fab"}
        hidden={abierto}
        aria-expanded={abierto}
        aria-controls={abierto ? panelId : undefined}
        onClick={() => (abierto ? cerrar() : setAbierto(true))}
      >
        <MuelaSoporte />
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
            <h2 id={tituloId} className="support-titulo"><MuelaSoporte />Soporte 24/7</h2>
            <button type="button" className="button ghost" onClick={cerrar}>
              Cerrar
            </button>
          </header>
          <details className="notice warn support-aviso">
            <summary>Responde una IA. No escribas claves, códigos ni datos de pacientes. <span className="ver-mas">Ver más</span><span className="ver-menos">Ver menos</span></summary>
            <p>No escribas contraseñas, códigos ni datos de pacientes. Tapamos las claves y los códigos, pero es mejor no ponerlos.</p>
          </details>
          {pista && <DeviceHint texto={pista} />}
          <ul ref={listaRef} className="support-list" aria-live="polite">
            {[{ de: "ayuda" as const, texto: bienvenida }, ...mensajes].map((m, i) => (
              <li key={i} className="support-item">
                <div className={`support-msg ${m.de}`}>{m.de === "usuario" ? m.texto : <TextoChat texto={m.texto} />}</div>
              </li>
            ))}
          </ul>
          {enviando && <p className="support-status">Escribiendo…</p>}
          {tapado && <p className="notice warn support-aviso" role="alert">{AVISO_TAPADO}</p>}
          {error && <p className="notice error" role="alert">{error}</p>}
          {agotado ? (
            <div className="stack">
              <p>
                Escríbenos a <a href={`mailto:${contacto}`}>{contacto}</a>. Estas respuestas siguen aquí:
              </p>
              {guia.map((g) => (
                <details key={g.titulo}>
                  <summary>{g.titulo}</summary>
                  <div className="support-msg ayuda"><TextoChat texto={g.respuesta} /></div>
                </details>
              ))}
              <Link href="/recuperar" className="button primary">
                Ir a recuperar el acceso
              </Link>
            </div>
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
