import { redirect } from "next/navigation";
import ActionForm from "@/components/ActionForm";
import Brand from "@/components/Brand";
import Campo from "@/components/Campo";
import PersonaFields from "@/components/PersonaFields";
import PublicSupportChat from "@/components/PublicSupportChat";
import { hasUsers } from "@/lib/accounts";
import { ACEPTO_WHATSAPP, PARA_QUE } from "@/lib/contacto";
import { publicoActivo } from "@/lib/support/public";
import { setupAction } from "../actions";
import NewPasswordFields from "@/components/NewPasswordFields";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  if (await hasUsers()) redirect("/ingresar");
  return (
    <main className="page narrow-page">
      <Brand />
      <h1>Configure su consultorio</h1>
      <p className="muted">Se hace una sola vez. Esta cuenta será la del odontólogo.</p>
      <ActionForm action={setupAction} submit="Crear consultorio">
        <Campo nombre="clinic" vacio="Escriba el nombre del consultorio.">
          <label>Nombre del consultorio <input name="clinic" required data-aviso="" /></label>
        </Campo>
        <label>RIF (opcional) <input name="rif" placeholder="J-12345678-9" /></label>
        <PersonaFields medico propio campoNombre="full_name" />
        <p className="muted">{PARA_QUE}</p>
        <label className="check"><input type="checkbox" name="whatsapp_soporte" /> {ACEPTO_WHATSAPP}</label>
        <NewPasswordFields label="Contraseña (mínimo 8)" repeatLabel="Repita la contraseña" />
      </ActionForm>
      {publicoActivo() && <PublicSupportChat />}
    </main>
  );
}
