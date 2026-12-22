"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import Icon, { IconName } from "@/components/Icon";

const ITEMS: { href: string; label: string; icon: IconName; dentistOnly?: boolean }[] = [
  { href: "/", label: "Agenda", icon: "calendar" },
  { href: "/pacientes", label: "Pacientes", icon: "users" },
  { href: "/caja", label: "Caja", icon: "wallet" },
  { href: "/papeleo", label: "Papeleo", icon: "file", dentistOnly: true },
  { href: "/ajustes", label: "Ajustes", icon: "gear" },
];

export default function Nav({ dentist }: { dentist: boolean }) {
  const path = usePathname();
  return (
    <nav className="nav">
      {ITEMS.filter((item) => dentist || !item.dentistOnly).map((item) => {
        const active = item.href === "/" ? path === "/" || path.startsWith("/citas") || path === "/manana" || path === "/seguimiento" : path.startsWith(item.href);
        return (
          <Link key={item.href} href={item.href} className={active ? "active" : ""} aria-current={active ? "page" : undefined}>
            <i><Icon name={item.icon} size={22} /></i>
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
