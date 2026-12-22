import { DURATIONS } from "@/lib/catalog";

export default function SlotFields({ date, reason = "", minutes = 45 }: { date: string; reason?: string; minutes?: number }) {
  return (
    <>
      <div className="row">
        <label>Fecha <input type="date" name="date" defaultValue={date} required /></label>
        <label>Hora <input type="time" name="time" step={300} required /></label>
        <label className="narrow">Duración
          <select name="minutes" defaultValue={minutes}>
            {[...new Set([...DURATIONS, minutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m} min</option>)}
          </select>
        </label>
      </div>
      <label>Motivo <input name="reason" defaultValue={reason} placeholder="Control, dolor, limpieza…" /></label>
    </>
  );
}
