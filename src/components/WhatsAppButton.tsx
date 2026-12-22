"use client";

import { startTransition } from "react";

/** Abre WhatsApp con el mensaje escrito; la persona lo revisa y pulsa enviar allí. */
export default function WhatsAppButton({ href, onSend, label, primary }: { href: string; onSend: () => Promise<void>; label: string; primary?: boolean }) {
  return (
    <a className={primary ? "button primary" : "button"} href={href} target="_blank" rel="noopener noreferrer" onClick={() => startTransition(onSend)}>
      {label}
    </a>
  );
}
