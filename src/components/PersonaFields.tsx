import Campo from "@/components/Campo";
import { EmailField, PhoneField } from "@/components/ContactFields";
import TratoSelect from "@/components/TratoSelect";
import { SPECIALTIES } from "@/lib/doctors";

export function UsuarioField({ propio }: { propio?: boolean }) {
  return (
    <Campo nombre="username" vacio="Escriba el usuario.">
      <label>Usuario <input name="username" autoCapitalize="none" autoComplete={propio ? "username" : "off"} required data-aviso="" /></label>
    </Campo>
  );
}

/** Datos de una persona nueva, todos obligatorios: los mismos en «Usuarios» y al configurar el consultorio. */
export default function PersonaFields({ medico, propio, campoNombre = "name" }: { medico?: boolean; propio?: boolean; campoNombre?: string }) {
  return (
    <>
      <div className="row">
        <TratoSelect obligatorio />
        <Campo nombre="name" vacio="Escriba el nombre y apellido.">
          <label>{propio ? "Su nombre y apellido" : "Nombre y apellido"} <input name={campoNombre} required autoComplete={propio ? "name" : "off"} data-aviso="" /></label>
        </Campo>
      </div>
      {medico && (
        <div className="row">
          <Campo nombre="specialty" vacio="Elija la especialidad.">
            <label>Especialidad
              <select name="specialty" defaultValue="" required data-aviso="">
                <option value="">Elija</option>
                {SPECIALTIES.map((s) => <option key={s}>{s}</option>)}
              </select>
            </label>
          </Campo>
          <Campo nombre="other" vacio="Escriba la especialidad.">
            <label>Si es «Otra», cuál <input name="other" maxLength={60} /></label>
          </Campo>
        </div>
      )}
      <UsuarioField propio={Boolean(propio)} />
      <EmailField etiqueta={propio ? undefined : "Correo"} propio={Boolean(propio)} />
      <PhoneField etiqueta={propio ? undefined : "Teléfono móvil"} propio={Boolean(propio)} />
    </>
  );
}
