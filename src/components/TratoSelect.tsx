import Campo from "@/components/Campo";
import { SIN_TRATO, TRATOS } from "@/lib/trato";

export default function TratoSelect({ actual = "", obligatorio }: { actual?: string; obligatorio?: boolean }) {
  if (obligatorio) {
    return (
      <Campo nombre="title" vacio="Elija el trato." className="narrow">
        <label>Trato
          <select name="title" defaultValue="" required data-aviso="">
            <option value="">Elija</option>
            {TRATOS.map((t) => <option key={t}>{t}</option>)}
            <option value={SIN_TRATO}>Sin trato</option>
          </select>
        </label>
      </Campo>
    );
  }
  return (
    <label className="narrow">Trato
      <select name="title" defaultValue={actual}>
        <option value="">Sin trato</option>
        {TRATOS.map((t) => <option key={t}>{t}</option>)}
      </select>
    </label>
  );
}
