"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Vuelve a pedir la pantalla cada pocos segundos (para ver el QR nuevo o el estado «Conectado»). */
export default function RefrescarCada({ segundos }: { segundos: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, segundos * 1000);
    return () => clearInterval(timer);
  }, [router, segundos]);
  return null;
}
