import localFont from "next/font/local";

// Solo para el nombre del consultorio en el menú (Source Serif 4, OFL: ver OFL.txt). Subconjunto latino, peso 700.
// «block» con precarga: no se ve primero otra letra y luego cambia.
export const fuenteNombre = localFont({
  src: "./source-serif-4-latin-700-normal.woff2",
  weight: "700",
  display: "block",
  adjustFontFallback: "Times New Roman",
});
