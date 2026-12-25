// Lista cerrada de temas. Sin dependencias de servidor: también la usa el navegador.
export const TEMAS = [
  { id: "white", nombre: "White", barra: "#f2f6fb", lema: "" },
  { id: "celeste", nombre: "Celeste", barra: "#4fb4ee", lema: "Su consultorio, claro y en orden." },
  { id: "mosaico", nombre: "Mosaico", barra: "#dfdeec", lema: "Todo su consultorio, a la vista." },
  { id: "vivo", nombre: "Vivo", barra: "#e9eaef", lema: "Citas, historia y caja, en su sitio." },
  { id: "esmeralda", nombre: "Esmeralda", barra: "#1b654d", lema: "Su consultorio, con esmero." },
  { id: "menta", nombre: "Menta", barra: "#eceef1", lema: "Su consultorio, en calma." },
  { id: "black", nombre: "Black", barra: "#030303", lema: "Su consultorio, con claridad." },
] as const;

export type Tema = (typeof TEMAS)[number]["id"];

/** Cookie con solo el nombre del tema, para pintar las páginas sin sesión. */
export const COOKIE_TEMA = "citadent_tema";

/** Temas que llevan el menú angosto en computadora. Quitar «menta» de aquí le da el ancho. */
export const MENU_ANGOSTO: Tema[] = ["menta"];

/** Claro u oscuro es de cada equipo: otra cookie, sin tocar el tema del consultorio. */
export const COOKIE_MODO = "citadent_modo";
export type Modo = "claro" | "oscuro";
export const esModo = (v: unknown): v is Modo => v === "claro" || v === "oscuro";
/** Oscuro es Black; claro, el del consultorio (White si ese es Black). Sin elección manda el consultorio. */
export const temaConModo = (tema: Tema, modo: unknown): Tema => (modo === "oscuro" ? "black" : modo === "claro" && tema === "black" ? "white" : tema);

export const esTema = (v: unknown): v is Tema => TEMAS.some((t) => t.id === v);
export const temaInfo = (id: Tema) => TEMAS.find((t) => t.id === id)!;
