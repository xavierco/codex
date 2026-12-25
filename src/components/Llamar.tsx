"use client";

import { useEffect, useState, type ReactNode } from "react";

let yaAvisado = false;

/**
 * «Llamar» y «Copiar número». El navegador interno de Telegram (y de otras apps) no abre los enlaces tel:, y no hay
 * forma fiable de reconocerlo en todos, así que «Copiar número» se ofrece siempre. Si se reconoce, se avisa una vez.
 */
export default function Llamar({ phone, className = "button", label, copiar = true, children }: { phone: string; className?: string; label?: string; copiar?: boolean; children: ReactNode }) {
  const [aviso, setAviso] = useState(false);

  useEffect(() => {
    const w = window as unknown as { TelegramWebview?: unknown; TelegramWebviewProxy?: unknown };
    const interno = Boolean(w.TelegramWebview || w.TelegramWebviewProxy) || /Telegram|FBAN|FBAV|FB_IAB|Instagram|; wv\)/.test(navigator.userAgent);
    if (!interno || yaAvisado) return;
    yaAvisado = true; // una sola vez, aunque haya varios botones en la pantalla
    try {
      if (localStorage.getItem("citadent-aviso-llamar")) return;
      localStorage.setItem("citadent-aviso-llamar", "1");
    } catch {
      // Sin almacenamiento: se avisa igual.
    }
    setAviso(true);
  }, []);

  return (
    <>
      <a className={className} href={`tel:${phone}`} aria-label={label}>{children}</a>
      {copiar && <CopiarNumero phone={phone} />}
      <span role="status" className="small llamar-nota">{aviso ? "Abre Citadent en Chrome o Safari para poder llamar." : ""}</span>
    </>
  );
}

export function CopiarNumero({ phone }: { phone: string }) {
  const [copiado, setCopiado] = useState<boolean | null>(null);

  async function copiarlo() {
    try {
      await navigator.clipboard.writeText(phone);
      setCopiado(true);
    } catch {
      // Por http (red local) no hay portapapeles moderno.
      const area = document.createElement("textarea");
      area.value = phone;
      area.readOnly = true;
      document.body.append(area);
      area.select();
      setCopiado(document.execCommand("copy"));
      area.remove();
    }
  }

  return (
    <>
      <button type="button" className="button ghost" onClick={copiarlo}>{copiado ? "Número copiado" : "Copiar número"}</button>
      <span role="status" className="small llamar-nota">{copiado === false ? `No se pudo copiar: ${phone}` : ""}</span>
    </>
  );
}
