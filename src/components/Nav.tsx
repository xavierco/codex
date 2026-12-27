"use client";

import { type CSSProperties, Fragment, useEffect, useRef, useState } from "react";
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
  { href: "/pendientes", label: "Pendientes", icon: "clock", tono: "ambar", lateral: true },
  { href: "/usuarios", label: "Usuarios", icon: "userPlus", tono: "azul", lateral: true },
  { href: "/ajustes", label: "Ajustes", icon: "gear", tono: "morado" },
];

/** La muelita de los temas baja por el menú hasta la opción activa; solo se mueve al cambiar de sección. */
function Muelita({ path }: { path: string }) {
  const yo = useRef<HTMLSpanElement>(null);
  const [sitio, setSitio] = useState<CSSProperties>();
  useEffect(() => {
    const menu = yo.current!.parentElement!;
    const medir = () => {
      const a = [...menu.querySelectorAll<HTMLElement>("a[aria-current]")].find((e) => e.offsetWidth > 0);
      setSitio(a ? ({ "--x": `${a.offsetLeft}px`, "--y": `${a.offsetTop}px`, "--w": `${a.offsetWidth}px`, "--h": `${a.offsetHeight}px` } as CSSProperties) : undefined);
    };
    medir();
    const vigia = new ResizeObserver(medir);
    vigia.observe(menu);
    return () => vigia.disconnect();
  }, [path]);
  // Sin sitio aún no se pinta: así la primera vez aparece en su lugar, sin recorrer el menú.
  return <span ref={yo} className={sitio ? "muelita" : undefined} hidden={!sitio} style={sitio} aria-hidden="true" />;
}

/** `ocultos`: lo que este perfil no puede abrir (lo decide permisos.ts en el servidor). */
export default function Nav({ ocultos, muelita }: { ocultos: string[]; muelita?: string }) {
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
      {/* Con la clave del tema vuelve a medir al pasar de claro a oscuro. */}
      {muelita && <Muelita key={muelita} path={path} />}
    </nav>
  );
}
