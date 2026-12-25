import type { Medico } from "@/lib/doctors";

type Props = {
  opciones: Medico[];
  actual?: string | null;
  etiqueta?: string;
  name?: string;
  onChange?: (id: string) => void;
};

/** Sin opciones (un solo médico) no pinta nada. */
export default function MedicoSelect({ opciones, actual, etiqueta = "Atendido por", name = "doctor_id", onChange }: Props) {
  if (!opciones.length) return null;
  return (
    <label>{etiqueta}
      <select name={name} defaultValue={actual ?? ""} onChange={onChange && ((e) => onChange(e.target.value))}>
        {opciones.map((m) => <option key={m.id} value={m.id}>{m.nombre}{m.especialidad ? ` · ${m.especialidad}` : ""}{m.activo ? "" : " (inactivo)"}</option>)}
      </select>
    </label>
  );
}
