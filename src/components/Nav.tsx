"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "Agenda" },
  { href: "/pacientes", label: "Pacientes" },
  { href: "/caja", label: "Caja" },
  { href: "/papeleo", label: "Papeleo", dentistOnly: true },
  { href: "/ajustes", label: "Ajustes" },
];

export default function Nav({ dentist }: { dentist: boolean }) {
  const path = usePathname();
  return (
    <nav className="nav">
      {ITEMS.filter((item) => dentist || !item.dentistOnly).map((item) => {
        const active = item.href === "/" ? path === "/" || path.startsWith("/citas") || path === "/manana" : path.startsWith(item.href);
        return (
          <Link key={item.href} href={item.href} className={active ? "active" : ""} aria-current={active ? "page" : undefined}>
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
