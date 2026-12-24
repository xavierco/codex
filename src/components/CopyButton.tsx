"use client";

import { useRef, useState } from "react";

/** Funciona también por http en la red local, donde el portapapeles moderno no existe. */
export default function CopyButton({ text, boton = "Copiar datos", etiqueta = "Datos para la factura" }: { text: string; boton?: string; etiqueta?: string }) {
  const area = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      area.current!.select();
      if (!document.execCommand("copy")) return;
    }
    setCopied(true);
  }

  return (
    <div className="stack">
      <textarea ref={area} readOnly value={text} rows={text.split("\n").length + 1} aria-label={etiqueta} />
      <button type="button" className="button primary" onClick={copy}>{copied ? "Copiado" : boton}</button>
    </div>
  );
}
