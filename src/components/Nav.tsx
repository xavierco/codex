"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "Agenda" },
  { href: "/pacientes", label: "Pacientes" },
  { href: "/ajustes", label: "Ajustes" },
];

export default function Nav() {
  const path = usePathname();
  return (
    <nav className="nav">
      {ITEMS.map((item) => {
        const active = item.href === "/" ? path === "/" || path.startsWith("/citas") : path.startsWith(item.href);
        return (
          <Link key={item.href} href={item.href} className={active ? "active" : ""} aria-current={active ? "page" : undefined}>
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
