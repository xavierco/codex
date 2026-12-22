import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = { title: "Consultorio", description: "Agenda e historia clínica odontológica" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f2f6fb" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es-VE">
      <body>{children}</body>
    </html>
  );
}
