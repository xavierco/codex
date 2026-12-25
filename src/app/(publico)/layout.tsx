import type { ReactNode } from "react";
import BotonModo from "@/components/BotonModo";
import SoportePagina from "@/components/SoportePagina";
import { temaActual } from "@/lib/tema-actual";

export const dynamic = "force-dynamic";

/** Páginas sin menú. El chat vive aquí y no en cada página: al pasar de una a otra no se pierde. */
export default async function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <BotonModo oscuro={(await temaActual()) === "black"} publica />
      {children}
      <SoportePagina />
    </>
  );
}
