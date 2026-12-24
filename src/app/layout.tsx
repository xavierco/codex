import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = { title: "Consultorio", description: "Agenda e historia clínica odontológica" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f2f6fb" };

// Corre antes de pintar: fija siempre data-theme="crema" (diseño único) y limpia la elección antigua de tema azul.
const TEMA_INICIAL = "document.documentElement.setAttribute('data-theme','crema');try{localStorage.removeItem('citadent-tema')}catch(e){}";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es-VE">
      <head>
        <script dangerouslySetInnerHTML={{ __html: TEMA_INICIAL }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
