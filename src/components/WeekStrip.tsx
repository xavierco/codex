import Link from "next/link";
import Icon from "@/components/Icon";
import { addDays, formatDay } from "@/lib/time";

const NAMES = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];

/** Lunes de la semana a la que pertenece el día. */
export function weekStart(day: string): string {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}

export default function WeekStrip({ selected, today, busy, medico, sede }: { selected: string; today: string; busy: Set<string>; medico?: string; sede?: string }) {
  // Los filtros por médico y por sede se conservan al cambiar de día.
  const q = (medico ? `&medico=${medico}` : "") + (sede ? `&branch_id=${sede}` : "");
  const monday = weekStart(selected);
  const month = new Intl.DateTimeFormat("es-VE", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${selected}T12:00:00Z`));
  const arrow = (offset: number, label: string, icon: "left" | "right") => (
    <Link className="icon-button" href={`/?dia=${addDays(selected, offset)}${q}`} aria-label={label}><Icon name={icon} /></Link>
  );
  return (
    <section className="stack">
      <div className="split">
        {arrow(-7, "Semana anterior", "left")}
        <h2 className="month">{month}</h2>
        {arrow(7, "Semana siguiente", "right")}
      </div>
      <nav className="week" aria-label="Días de la semana">
        {NAMES.map((name, i) => {
          const day = addDays(monday, i);
          const classes = ["day", day === selected && "selected", day === today && "today", busy.has(day) && "busy"].filter(Boolean).join(" ");
          return (
            <Link key={day} className={classes} href={day === today && !q ? "/" : `/?dia=${day}${q}`} aria-current={day === selected ? "date" : undefined} aria-label={`${formatDay(day)}${busy.has(day) ? ", con citas" : ""}`}>
              <span>{name}</span>
              <strong>{Number(day.slice(8))}</strong>
              <em />
            </Link>
          );
        })}
      </nav>
    </section>
  );
}
