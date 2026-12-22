"use client";

import { useRef, useState } from "react";

/** Funciona también por http en la red local, donde el portapapeles moderno no existe. */
export default function CopyButton({ text }: { text: string }) {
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
      <textarea ref={area} readOnly value={text} rows={text.split("\n").length + 1} aria-label="Datos para la factura" />
      <button type="button" className="button primary" onClick={copy}>{copied ? "Copiado" : "Copiar datos"}</button>
    </div>
  );
}
