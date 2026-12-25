// El trato se guarda delante del nombre («Dra. Ana Pérez»): así se ve igual en todas partes.
// Sin dependencias de servidor. El trato lo elige la persona: nunca se deduce de su nombre.
export const TRATOS = ["Dr.", "Dra."];
/** Al dar de alta hay que elegir: también «Sin trato» es una elección. */
export const SIN_TRATO = "-";
const PREFIJO = /^(?:(?:dr|dra|doctor|doctora)(?:\.\s*|\s+))+/i;

/** Para el formulario: lo que ya esté escrito delante, y el resto. */
export function separarTrato(completo: string): { trato: string; nombre: string } {
  const limpio = completo.trim().replace(/\s+/g, " ");
  const escrito = PREFIJO.exec(limpio)?.[0];
  if (!escrito) return { trato: "", nombre: limpio };
  return { trato: /^(dra|doctora)/i.test(escrito) ? "Dra." : "Dr.", nombre: limpio.slice(escrito.length) };
}

/** Con trato elegido no se repite el que ya venga escrito; sin trato, el nombre queda como se escribió. */
export function conTrato(trato: string, nombre: string): string {
  if (!TRATOS.includes(trato)) return nombre.trim().replace(/\s+/g, " ");
  const resto = separarTrato(nombre).nombre;
  // Con un nombre demasiado corto no se antepone nada: así lo rechaza la validación de cada formulario.
  return resto.length < 3 ? resto : `${trato} ${resto}`;
}
