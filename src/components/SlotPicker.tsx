"use client";

import { useEffect, useRef, useState } from "react";
import { caracasInstant, formatTime } from "@/lib/time";

type Busy = { start: string; end: string; patient: string };
type Disponibilidad = { date: string; closed: boolean; reason?: string; busy: Busy[]; free: string[] };

const ESPERA_MS = 250;

function aMinutos(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** Hora en formato de la app (9:00 a. m.); si no se puede, HH:MM. */
function etiqueta(day: string, hhmm: string): string {
  const instante = caracasInstant(day, hhmm);
  return instante ? formatTime(instante) : hhmm;
}

type Props = { ignoreId?: string };

/** Horas libres y ocupadas del día del formulario más cercano. Solo informa: el servidor valida igual. */
export default function SlotPicker({ ignoreId }: Props) {
  const anchor = useRef<HTMLElement>(null);
  const [dia, setDia] = useState("");
  const [hora, setHora] = useState("");
  const [minutos, setMinutos] = useState(45);
  const [datos, setDatos] = useState<Disponibilidad | null>(null);
  const [cargando, setCargando] = useState(true);
  const [fallo, setFallo] = useState(false);

  useEffect(() => {
    const form = anchor.current?.closest("form");
    if (!form) return;

    const campo = (nombre: string) => form.elements.namedItem(nombre) as HTMLInputElement | HTMLSelectElement | null;
    const leer = () => ({
      d: campo("date")?.value ?? "",
      h: campo("time")?.value ?? "",
      m: Number(campo("minutes")?.value) || 45,
      medico: campo("doctor_id")?.value ?? "",
    });

    let timer: ReturnType<typeof setTimeout> | undefined;
    let control: AbortController | undefined;

    const pedir = (d: string, m: number, medico: string) => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        control?.abort();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
          setDatos(null);
          setCargando(false);
          return;
        }
        const mio = new AbortController();
        control = mio;
        setCargando(true);
        try {
          const params = new URLSearchParams({ fecha: d, min: String(m) });
          if (ignoreId) params.set("ignorar", ignoreId);
          if (medico) params.set("medico", medico);
          const res = await fetch(`/api/agenda/disponibilidad?${params}`, { credentials: "same-origin", cache: "no-store", signal: mio.signal });
          if (!res.ok) throw new Error(String(res.status));
          setDatos((await res.json()) as Disponibilidad);
          setFallo(false);
        } catch {
          if (!mio.signal.aborted) {
            setDatos(null);
            setFallo(true);
          }
        } finally {
          if (!mio.signal.aborted) setCargando(false);
        }
      }, ESPERA_MS);
    };

    const alCambiar = (event: Event) => {
      const origen = event.target as HTMLInputElement | HTMLSelectElement;
      const { d, h, m, medico } = leer();
      setDia(d);
      setHora(h);
      setMinutos(m);
      if (origen.name === "date" || origen.name === "minutes" || origen.name === "doctor_id") pedir(d, m, medico);
    };

    const { d, h, m, medico } = leer();
    setDia(d);
    setHora(h);
    setMinutos(m);
    pedir(d, m, medico);

    form.addEventListener("input", alCambiar);
    form.addEventListener("change", alCambiar);
    return () => {
      form.removeEventListener("input", alCambiar);
      form.removeEventListener("change", alCambiar);
      clearTimeout(timer);
      control?.abort();
    };
  }, [ignoreId]);

  function elegir(valor: string) {
    const input = anchor.current?.closest("form")?.elements.namedItem("time") as HTMLInputElement | null;
    if (!input) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, valor);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    setHora(valor);
  }

  const fin = hora ? aMinutos(hora) + minutos : 0;
  const choque =
    hora && datos && datos.date === dia
      ? datos.busy.find((b) => aMinutos(hora) < aMinutos(b.end) && fin > aMinutos(b.start))
      : undefined;
  const libres = datos && datos.date === dia ? datos.free : [];

  return (
    <section className="slot-picker" ref={anchor} hidden={fallo} aria-label="Disponibilidad del día">
      <p className="slot-picker-title">Disponibilidad del día</p>
      <p className="slot-status muted" aria-live="polite">{cargando ? "Buscando horas libres…" : ""}</p>

      {datos && datos.date === dia && datos.closed && (
        <p className="notice warn">{datos.reason ?? "Cerrado"}: no hay horario de atención ese día</p>
      )}

      {datos && datos.date === dia && !datos.closed && libres.length > 0 && (
        <div className="slot-chips" role="group" aria-label="Horas libres">
          {libres.map((t) => (
            <button
              key={t}
              type="button"
              className={t === hora ? "slot-chip libre elegida" : "slot-chip libre"}
              aria-pressed={t === hora}
              onClick={() => elegir(t)}
            >
              {etiqueta(dia, t)}
            </button>
          ))}
        </div>
      )}

      {datos && datos.date === dia && !datos.closed && libres.length === 0 && (
        <p className="muted">No quedan horas libres con esa duración</p>
      )}

      {datos && datos.date === dia && datos.busy.length > 0 && (
        <>
          <p className="slot-picker-label">Ocupado</p>
          <ul className="slot-chips">
            {datos.busy.map((b) => (
              <li key={`${b.start}-${b.patient}`} className="slot-chip ocupada">
                {etiqueta(dia, b.start)}–{etiqueta(dia, b.end)} · {b.patient}
              </li>
            ))}
          </ul>
        </>
      )}

      {choque && <p className="notice warn">Esa hora choca con la cita de {choque.patient}</p>}
    </section>
  );
}
