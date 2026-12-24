"use client";

import { startTransition } from "react";

/** Abre WhatsApp con el mensaje escrito; la persona lo revisa y pulsa enviar allí. */
export default function WhatsAppButton({ href, onSend, label, primary, className }: { href: string; onSend: () => Promise<void>; label: string; primary?: boolean; className?: string }) {
  return (
    <a className={className ?? (primary ? "button primary" : "button")} href={href} target="_blank" rel="noopener noreferrer" onClick={() => startTransition(onSend)}>
      {label}
    </a>
  );
}
