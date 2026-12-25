import DocumentoFields from "@/components/DocumentoFields";
import type { Patient } from "@/lib/patients";
import { formatPhone } from "@/lib/patients";

export default function PatientFields({ patient }: { patient?: Patient }) {
  return (
    <>
      <label>Nombre y apellido
        <input name="full_name" defaultValue={patient?.full_name} required autoComplete="off" />
      </label>
      <DocumentoFields tipo={patient?.id_type ?? "V"} numero={patient?.id_number ?? ""} />
      <div className="row">
        <label>Fecha de nacimiento
          <input type="date" name="birth_date" defaultValue={patient?.birth_date ?? ""} />
        </label>
        <label className="narrow">Sexo
          <select name="sex" defaultValue={patient?.sex ?? ""}>
            <option value="">—</option>
            <option value="F">F</option>
            <option value="M">M</option>
          </select>
        </label>
      </div>
      <label>Teléfono
        <input name="phone" type="tel" placeholder="0414-1234567" defaultValue={formatPhone(patient?.phone ?? null)} />
      </label>
      <label className="check">
        <input type="checkbox" name="whatsapp_opt_in" defaultChecked={patient?.whatsapp_opt_in === true} />
        Acepta recibir mensajes por WhatsApp sobre sus citas
      </label>
      <label>Correo <input name="email" type="email" defaultValue={patient?.email ?? ""} /></label>
      <label>Dirección <input name="address" defaultValue={patient?.address ?? ""} /></label>
      <fieldset>
        <legend>Representante (menores de edad)</legend>
        <label>Nombre <input name="guardian_name" defaultValue={patient?.guardian_name ?? ""} /></label>
        <label>Teléfono <input name="guardian_phone" type="tel" defaultValue={formatPhone(patient?.guardian_phone ?? null)} /></label>
      </fieldset>
    </>
  );
}
