import MedicoSelect from "@/components/MedicoSelect";
import type { Medico } from "@/lib/doctors";
import { DURATIONS } from "@/lib/catalog";
import SlotPicker from "@/components/SlotPicker";
import type { Branch } from "@/lib/branches";

type Props = { date: string; time?: string; reason?: string; minutes?: number; ignoreId?: string; medicos?: Medico[]; medico?: string | null;
  /** Las activas (y la de la cita). Solo se pregunta si hay dos o más activas. */
  sedes?: Branch[]; sede?: string | null;
};

export default function SlotFields({ date, time, reason = "", minutes = 45, ignoreId, medicos = [], medico, sedes = [], sede }: Props) {
  const preguntar = sedes.filter((b) => b.is_active).length >= 2;
  const elegida = sedes.find((b) => b.id === sede) ?? sedes.find((b) => b.is_default) ?? sedes[0];
  return (
    <>
      {preguntar && (
        <label>Sede
          <select name="branch_id" defaultValue={elegida?.id}>
            {sedes.filter((b) => b.is_active || b.id === sede).map((b) => <option key={b.id} value={b.id}>{b.name}{b.is_active ? "" : " (desactivada)"}</option>)}
          </select>
        </label>
      )}
      <MedicoSelect opciones={medicos} actual={medico} etiqueta="Médico" />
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
