"use client";

import { Fragment } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import Icon, { IconName } from "@/components/Icon";

// tono: color fijo de la ruta en el tema Crema (ver globals.css, data-tono). lateral: solo en el menú de computadora.
const ITEMS: { href: string; label: string; icon: IconName; tono: string; lateral?: boolean }[] = [
  { href: "/", label: "Agenda", icon: "calendar", tono: "azul" },
  { href: "/pacientes", label: "Pacientes", icon: "users", tono: "verde" },
  { href: "/caja", label: "Caja", icon: "wallet", tono: "naranja" },
  { href: "/reportes", label: "Reportes", icon: "chart", tono: "turquesa" },
  { href: "/papeleo", label: "Papeleo", icon: "file", tono: "rosa" },
  { href: "/usuarios", label: "Usuarios", icon: "userPlus", tono: "azul", lateral: true },
  { href: "/ajustes", label: "Ajustes", icon: "gear", tono: "morado" },
];

/** `ocultos`: lo que este perfil no puede abrir (lo decide permisos.ts en el servidor). */
export default function Nav({ ocultos }: { ocultos: string[] }) {
  const path = usePathname();
  return (
    <nav className="nav">
      {ITEMS.filter((item) => !ocultos.includes(item.href)).map((item) => {
        const active = item.href === "/" ? path === "/" || path.startsWith("/citas") || path === "/manana" || path === "/seguimiento" : path.startsWith(item.href);
        const enlace = (clase: string) => (
          <Link key={clase} href={item.href} data-tono={item.tono} className={clase} aria-current={active ? "page" : undefined}>
            <i><Icon name={item.icon} size={22} /></i>
            {item.label}
          </Link>
        );
        // En el teléfono Usuarios se abre desde Ajustes, así que allí se marca Ajustes; en computadora, Usuarios.
        if (item.href === "/ajustes" && path.startsWith("/usuarios")) return <Fragment key={item.href}>{enlace("active movil")}{enlace("lateral")}</Fragment>;
        return <Fragment key={item.href}>{enlace([active && "active", item.lateral && "lateral"].filter(Boolean).join(" "))}</Fragment>;
      })}
    </nav>
  );
}
