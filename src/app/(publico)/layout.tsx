import type { ReactNode } from "react";
import SoportePagina from "@/components/SoportePagina";

export const dynamic = "force-dynamic";

/** Páginas sin menú. El chat vive aquí y no en cada página: al pasar de una a otra no se pierde. */
export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <SoportePagina />
    </>
  );
}
