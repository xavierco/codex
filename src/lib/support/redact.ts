/** Quita datos personales de un texto antes de guardarlo o enviarlo: documentos, teléfonos, correos y números largos. */
const MARCA = "[dato oculto]";
export const MAX_TEXTO = 1000;

const PATRONES: RegExp[] = [
  // Correos.
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
  // Teléfonos internacionales (+58 / +57 y otros prefijos), con espacios o guiones.
  /\+\d{1,3}[\s-]?(?:\d[\s-]?){9,12}\d/g,
  // Teléfonos locales 04xx / 03xx / 02xx, con espacios o guiones.
  /\b0(?:4\d{2}|3\d{2}|2\d{2})[\s-]?\d{3}[\s-]?\d{4}\b/g,
  // Documentos con letra: V-12345678, E-12.345.678, J-123456789.
  /\b[VEJGPvejgp]-?\d{1,3}(?:\.?\d{3}){2,3}\b/g,
  // Números con puntos (cédulas escritas como 12.345.678).
  /\b\d{1,3}(?:\.\d{3}){2,3}\b/g,
  // Cualquier secuencia larga de dígitos (7 o más).
  /\b\d{7,}\b/g,
];

/** Sustituye datos personales por «[dato oculto]» y recorta el resultado a 1000 caracteres. */
export function redact(text: string): string {
  let out = String(text ?? "");
  for (const patron of PATRONES) out = out.replace(patron, MARCA);
  return out.slice(0, MAX_TEXTO);
}

/** Extra para el chat público (sin sesión): contraseñas, códigos y usuarios que escriba el visitante. */
const SECRETOS: [RegExp, string][] = [
  // «mi clave es …», «usuario: …»: se tapa lo que sigue hasta el final de la línea o un «y no…», «pero me…».
  [/\b(contraseña|contrasena|clave|password|pass|pin|c[oó]digo|usuario|user)(\s+(?:actual|nueva|vieja|de recuperaci[oó]n))?(\s+(?:es|era|ser[ií]a)(?![\p{L}])(?:\s*:)?|\s*[:=])[ \t]*(?!\[dato|(?:in)?correct[oa]\b|inv[aá]lid[oa]\b)\S.*?(?=$|[,;.]?\s+(?:y|pero)\s+(?:no|me|ahora)\b)/gimu, "$1$2$3 " + MARCA],
  // Código recibido por correo (XXXX-XXXX).
  [/\b[A-Z2-9]{4}-[A-Z2-9]{4}\b/gi, MARCA],
  // Código de recuperación en grupos (aunque vaya incompleto).
  [/\b[a-z0-9]{5}(?:-[a-z0-9]{5})+\b/gi, MARCA],
  // Palabras que mezclan letras y números, o letras y símbolos: parecen contraseñas o códigos.
  [/(?<![^\s,;:=("«])(?=[^\s,;]*\p{L})(?=[^\s,;]*\p{N})[^\s,;]{4,}/gu, MARCA],
  [/(?<!\S)(?=\S*\p{L})\S*[#$%^&*_+=~|\\@!]\S*[\p{L}\p{N}]\S*/gu, MARCA],
  // Códigos numéricos (4 cifras o más, aunque vayan separadas).
  [/\d(?:[\s.-]?\d){3,}/g, MARCA],
];

/** Palabras que suelen seguir a «clave» o «contraseña» en una pregunta normal (sin acentos). No son la contraseña. */
const COMUNES = new Set(
  ("a al ante antes actual anterior ahora aun asi aqui alli ayer anoche anteayer hoy manana hace desde hasta cuando donde como porque pero pues " +
    "que se me te le lo la el los las un una de del en con sin por para no si ya es era fue sera esta estaba este esa ese mi tu su " +
    "nueva nuevo vieja viejo correcta correcto incorrecta incorrecto invalida invalido erronea equivocada mala bien mal temporal provisional segura " +
    "otra otro vez semana mes dia tarde noche nunca siempre tambien tampoco todavia funciona funciono sirve sirvio entra entrar cambiar " +
    "recuperar restablecer generar escribir poner puse tenia tengo computadora telefono celular equipo recuperacion acceso ingreso ingresar " +
    "favor gracias correo email ayuda urgente nuevamente rechazada rechaza falla fallo principal personal original completa")
    .split(" "),
);

/**
 * «mi clave Perro»: tapa la palabra que sigue a «clave» si no es de uso común y además empieza en mayúscula
 * o cierra la frase («… y no entra» también cierra).
 */
function taparTrasClave(texto: string): string {
  return texto.replace(
    /(?<![\p{L}])(contraseñas?|contrasenas?|claves?|password|pin)([ \t]+)(["«']?)([\p{L}][^\s,;.?!"»']{2,})(?=(["»']?)(\s*$|\s*[,;.?!\n]|\s+(?:y|pero|no|me)(?![\p{L}]))|)/gimu,
    (todo, clave: string, espacio: string, comilla: string, palabra: string, _c?: string, cierre?: string) => {
      const simple = palabra.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
      if (COMUNES.has(simple) || /(?:ad|id)[ao]s?$|(?:ando|iendo)$/.test(simple)) return todo;
      const mayuscula = palabra[0] !== palabra[0].toLowerCase();
      return mayuscula || cierre !== undefined ? `${clave}${espacio}${comilla}${MARCA}` : todo;
    },
  );
}

export function redactPublico(text: string): string {
  let out = redact(text);
  for (const [patron, por] of SECRETOS) out = out.replace(patron, por);
  return taparTrasClave(out).slice(0, MAX_TEXTO);
}
