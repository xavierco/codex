import Link from "next/link";

const fecha = (iso: string) => new Intl.DateTimeFormat("es-VE", { timeZone: "America/Caracas", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

/** Aviso en todo el panel: la automatización está encendida pero WhatsApp no está conectado. */
export default function AvisoWhatsApp({ desde, puedeReconectar }: { desde: string | null; puedeReconectar: boolean }) {
  return (
    <div className="notice warn" role="alert">
      <p><strong>WhatsApp está desconectado{desde ? ` desde el ${fecha(desde)}` : ""}.</strong> Los recordatorios y avisos a pacientes no se están enviando.</p>
      {puedeReconectar
        ? <p><Link className="button primary" href="/ajustes/whatsapp">Reconectar WhatsApp</Link></p>
        : <p>Avise al administrador del consultorio para reconectarlo.</p>}
    </div>
  );
}
