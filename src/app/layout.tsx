import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { temaActual } from "@/lib/tema-actual";
import { MENU_ANGOSTO, temaInfo } from "@/lib/temas";
import "./globals.css";
import "./temas.css";

export const metadata: Metadata = { title: "Consultorio", description: "Agenda e historia clínica odontológica" };
export async function generateViewport(): Promise<Viewport> {
  return { width: "device-width", initialScale: 1, themeColor: temaInfo(await temaActual()).barra };
}

// Corre antes de pintar: fija siempre data-theme="crema" (diseño único) y limpia la elección antigua de tema azul.
const TEMA_INICIAL = "document.documentElement.setAttribute('data-theme','crema');try{localStorage.removeItem('citadent-tema')}catch(e){}";

export default async function RootLayout({ children }: { children: ReactNode }) {
  // El tema se pinta desde el servidor: no hay parpadeo. White no lleva atributo y queda como siempre.
  const tema = await temaActual();
  return (
    <html lang="es-VE" data-tema={tema === "white" ? undefined : tema} data-menu={MENU_ANGOSTO.includes(tema) ? "angosto" : undefined}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: TEMA_INICIAL }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
