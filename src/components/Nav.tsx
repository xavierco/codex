"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import Icon, { IconName } from "@/components/Icon";

// tono: color fijo de la ruta en el tema Crema (ver globals.css, data-tono).
const ITEMS: { href: string; label: string; icon: IconName; tono: string; dentistOnly?: boolean }[] = [
  { href: "/", label: "Agenda", icon: "calendar", tono: "azul" },
  { href: "/pacientes", label: "Pacientes", icon: "users", tono: "verde" },
  { href: "/caja", label: "Caja", icon: "wallet", tono: "naranja" },
  { href: "/papeleo", label: "Papeleo", icon: "file", tono: "rosa", dentistOnly: true },
  { href: "/ajustes", label: "Ajustes", icon: "gear", tono: "morado" },
];

export default function Nav({ dentist }: { dentist: boolean }) {
  const path = usePathname();
  return (
    <nav className="nav">
      {ITEMS.filter((item) => dentist || !item.dentistOnly).map((item) => {
        const active = item.href === "/" ? path === "/" || path.startsWith("/citas") || path === "/manana" || path === "/seguimiento" : path.startsWith(item.href);
        return (
          <Link key={item.href} href={item.href} data-tono={item.tono} className={active ? "active" : ""} aria-current={active ? "page" : undefined}>
            <i><Icon name={item.icon} size={22} /></i>
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
