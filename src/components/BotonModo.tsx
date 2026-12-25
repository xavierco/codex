import { modoAction } from "@/app/actions";
import Icon from "@/components/Icon";

/** Luna o sol. Solo cambia este equipo y no recarga: lo que se esté escribiendo y el chat siguen ahí. */
export default function BotonModo({ oscuro, publica }: { oscuro: boolean; publica?: boolean }) {
  const texto = oscuro ? "Cambiar a modo claro" : "Cambiar a modo oscuro";
  return (
    <form action={modoAction.bind(null, oscuro ? "claro" : "oscuro")} className={publica ? "modo publica" : "modo"}>
      <button className="icon-button" aria-label={texto} title={texto}><Icon name={oscuro ? "sun" : "moon"} size={18} /></button>
    </form>
  );
}
