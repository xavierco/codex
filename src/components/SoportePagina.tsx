import PublicSupportChat from "@/components/PublicSupportChat";
import SupportChat from "@/components/SupportChat";
import { pistaDeEquipo, textoPista } from "@/lib/equipo";
import { CONTACTO, correoActivo } from "@/lib/mail";
import { shortName } from "@/lib/messages";
import { currentUser, marcaGuardada } from "@/lib/session";
import { kbIngreso } from "@/lib/support/kb-ingreso";
import { publicoActivo } from "@/lib/support/public";
import { version } from "@/lib/version";

/** El soporte de las páginas fuera del menú: con sesión, el de la app; sin ella, la ayuda pública si está encendida. */
export default async function SoportePagina() {
  const user = await currentUser();
  if (user) return <SupportChat key={user.id} usuario={user.id} nombre={shortName(user.fullName).slice(0, 40)} v={version()} />;
  if (!publicoActivo()) return null;
  const porCorreo = correoActivo();
  const equipo = porCorreo ? await pistaDeEquipo(await marcaGuardada()) : null;
  const guia = kbIngreso(porCorreo).map(({ titulo, respuesta }) => ({ titulo, respuesta }));
  return <PublicSupportChat pista={equipo ? textoPista(equipo) : null} guia={guia} contacto={CONTACTO} />;
}
