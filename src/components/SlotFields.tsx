import { DURATIONS } from "@/lib/catalog";
import SlotPicker from "@/components/SlotPicker";

type Props = { date: string; time?: string; reason?: string; minutes?: number; ignoreId?: string };

export default function SlotFields({ date, time, reason = "", minutes = 45, ignoreId }: Props) {
  return (
    <>
      <div className="row">
        <label>Fecha <input type="date" name="date" defaultValue={date} required /></label>
        <label>Hora <input type="time" name="time" step={300} defaultValue={time} required /></label>
        <label className="narrow">Duración
          <select name="minutes" defaultValue={minutes}>
            {[...new Set([...DURATIONS, minutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m} min</option>)}
          </select>
        </label>
      </div>
      <SlotPicker ignoreId={ignoreId} />
      <label>Motivo <input name="reason" defaultValue={reason} placeholder="Control, dolor, limpieza…" /></label>
    </>
  );
}
