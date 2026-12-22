"use client";

import { useState, useTransition } from "react";
import { toothAction } from "@/app/actions";
import { CONDITIONS, DECIDUOUS, isPatientRight, isUpper, PERMANENT, Surface, SURFACES, ToothState } from "@/lib/odontogram";

const colorOf = (key: string | undefined) => CONDITIONS.find((c) => c.key === key)?.color ?? "transparent";
const labelOf = (key: string) => CONDITIONS.find((c) => c.key === key)?.label ?? key;

/** Qué cara del diente corresponde a cada zona del dibujo. */
function zones(tooth: number): { surface: Surface; points: string }[] {
  const top: Surface = isUpper(tooth) ? "V" : "L";
  const bottom: Surface = isUpper(tooth) ? "L" : "V";
  const right: Surface = isPatientRight(tooth) ? "M" : "D";
  const left: Surface = isPatientRight(tooth) ? "D" : "M";
  return [
    { surface: top, points: "0,0 40,0 28,12 12,12" },
    { surface: right, points: "40,0 40,40 28,28 28,12" },
    { surface: bottom, points: "40,40 0,40 12,28 28,28" },
    { surface: left, points: "0,40 0,0 12,12 12,28" },
    { surface: "O", points: "12,12 28,12 28,28 12,28" },
  ];
}

function ToothDrawing({ tooth, state, selected, onPick }: { tooth: number; state?: ToothState; selected?: Surface | null; onPick?: (s: Surface) => void }) {
  const whole = CONDITIONS.find((c) => c.key === state?.whole);
  return (
    <svg viewBox="-1 -1 42 42" className={state?.whole === "ausente" ? "tooth missing" : "tooth"}>
      {zones(tooth).map((zone) => (
        <polygon
          key={zone.surface}
          points={zone.points}
          fill={colorOf(state?.surfaces[zone.surface])}
          className={selected === zone.surface ? "zone picked" : "zone"}
          onClick={onPick && (() => onPick(zone.surface))}
        />
      ))}
      {whole && <text x="20" y="26" textAnchor="middle" fill={whole.color} className="mark">{whole.mark}</text>}
    </svg>
  );
}

export default function Odontogram({ patientId, chart, child }: { patientId: string; chart: [number, ToothState][]; child: boolean }) {
  const states = new Map(chart);
  const [deciduous, setDeciduous] = useState(child);
  const [tooth, setTooth] = useState<number | null>(null);
  const [surface, setSurface] = useState<Surface | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const set = deciduous ? DECIDUOUS : PERMANENT;
  const state = tooth ? states.get(tooth) : undefined;

  function mark(condition: string) {
    if (!tooth) return;
    setError("");
    start(async () => {
      const result = await toothAction(patientId, tooth, surface, condition);
      if (result.error) setError(result.error);
    });
  }

  const quadrant = (teeth: number[]) => (
    <div className="quadrant">
      {teeth.map((n) => (
        <button key={n} type="button" className={n === tooth ? "tooth-button active" : "tooth-button"}
          aria-label={`Diente ${n}`} onClick={() => { setTooth(n); setSurface(null); setError(""); }}>
          <ToothDrawing tooth={n} state={states.get(n)} />
          <span>{n}</span>
        </button>
      ))}
    </div>
  );

  return (
    <div className="stack">
      <div className="actions">
        <button type="button" className={deciduous ? "button" : "button primary"} onClick={() => { setDeciduous(false); setTooth(null); }}>Permanentes</button>
        <button type="button" className={deciduous ? "button primary" : "button"} onClick={() => { setDeciduous(true); setTooth(null); }}>Temporales</button>
      </div>
      <p className="muted">A la izquierda está el lado derecho del paciente. Toque un diente.</p>
      <div className="arch">{quadrant(set.upper[0])}{quadrant(set.upper[1])}</div>
      <div className="arch">{quadrant(set.lower[0])}{quadrant(set.lower[1])}</div>

      {tooth && (
        <section className="card panel" aria-label={`Diente ${tooth}`}>
          <div className="split">
            <h2>Diente {tooth}</h2>
            <button type="button" className="button ghost" onClick={() => setTooth(null)}>Cerrar</button>
          </div>
          <div className="big-tooth"><ToothDrawing tooth={tooth} state={state} selected={surface} onPick={setSurface} /></div>
          <div className="actions" role="group" aria-label="Zona a marcar">
            <button type="button" className={surface === null ? "button chip selected" : "button chip"} onClick={() => setSurface(null)}>Diente completo</button>
            {SURFACES.map((s) => (
              <button type="button" key={s.key} className={surface === s.key ? "button chip selected" : "button chip"} onClick={() => setSurface(s.key)}>
                {s.label}
              </button>
            ))}
          </div>
          <div className="actions" role="group" aria-label="Condición">
            {CONDITIONS.filter((c) => (surface ? c.onSurface : c.onTooth)).map((c) => (
              <button type="button" key={c.key} className="button" disabled={pending} onClick={() => mark(c.key)}>
                <i className="dot" style={{ background: c.color }} />{c.label}
              </button>
            ))}
          </div>
          {error && <p className="notice error" role="alert">{error}</p>}
          <p className="muted">
            {[
              state?.whole && labelOf(state.whole),
              ...SURFACES.filter((s) => state?.surfaces[s.key]).map((s) => `${s.label}: ${labelOf(state!.surfaces[s.key]!)}`),
            ].filter(Boolean).join(" · ") || "Sin marcas"}
          </p>
        </section>
      )}
    </div>
  );
}
