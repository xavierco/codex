import { contactAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import { PhoneField } from "@/components/ContactFields";
import { contactoDe } from "@/lib/accounts";
import { ACEPTO_WHATSAPP, PARA_QUE } from "@/lib/contacto";
import type { User } from "@/lib/core";
import { formatPhone } from "@/lib/patients";

export default async function PhoneSection({ user }: { user: User }) {
  const { phone, acepta } = await contactoDe(user.id);
  const prefijo = phone?.slice(1, 3) ?? "58";
  return (
    <>
      {phone && <p className="notice ok" role="status">Tu teléfono: {formatPhone(phone)}{acepta ? " · aceptas avisos de soporte por WhatsApp" : ""}</p>}
      <details open={!phone}>
        <summary>{phone ? "Cambiar mi teléfono o los avisos" : "Mi teléfono móvil"}</summary>
        <p className="muted">{PARA_QUE} Es el tuyo, no el del consultorio: tus pacientes no lo ven.</p>
        <ActionForm action={contactAction} submit="Guardar teléfono">
          <PhoneField prefijo={prefijo} numero={phone ? (prefijo === "58" ? formatPhone(phone) : phone.slice(3)) : ""} required={user.role === "odontologo"} />
          <label className="check"><input type="checkbox" name="whatsapp_soporte" defaultChecked={acepta} /> {ACEPTO_WHATSAPP}</label>
        </ActionForm>
      </details>
    </>
  );
}
