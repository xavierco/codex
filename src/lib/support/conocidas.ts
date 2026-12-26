/**
 * Fallas conocidas, como datos versionados: qué pasó, causa, arreglo, desde qué versión está corregida y la frase para
 * el cliente. Solo casos reales de este código. Se prueba en orden: gana la primera que encaje.
 */
import type { TipoFalla } from "@/lib/fallas";

export type Conocida = {
  tipo: TipoFalla;
  codigo?: RegExp;
  ruta?: string;
  que: string;
  causa: string;
  arreglo: string;
  /** Versión de package.json a partir de la cual ya no ocurre. */
  desde?: string;
  frase: string;
};

export const CONOCIDAS: Conocida[] = [
  {
    tipo: "version",
    que: "Pestaña abierta con una versión anterior",
    causa: "La aplicación se actualizó mientras la pantalla estaba abierta.",
    arreglo: "Actualizar la pantalla (se recarga sola si no hay nada escrito).",
    frase: "Tu pantalla es de antes de la última actualización.",
  },
  {
    tipo: "tasa",
    codigo: /^(UNABLE_|SELF_SIGNED|CERT_)/,
    que: "No se puede leer la tasa: certificado del BCV",
    causa: "El BCV cambió la autoridad que firma su certificado.",
    arreglo: "Actualizar src/lib/bcv-ca.ts y publicar. Mientras, escribir la tasa a mano.",
    frase: "El BCV cambió algo en su página segura; mientras lo arreglamos puedes escribir la tasa a mano en Caja.",
  },
  {
    tipo: "tasa",
    que: "No se pudo traer la tasa del BCV",
    causa: "bcv.org.ve no respondió o cambió su página.",
    arreglo: "Se reintenta sola cada 30 minutos; escribirla a mano en Caja.",
    frase: "La página del BCV no está respondiendo; puedes escribir la tasa a mano en Caja.",
  },
  {
    tipo: "respaldo",
    codigo: /^(ENOSPC|ENOENT|EACCES|EPERM|EROFS)$/,
    que: "La copia de seguridad no se pudo escribir",
    causa: "La carpeta de respaldo no está disponible o no tiene espacio.",
    arreglo: "Revisar que el disco esté conectado, con permisos y con espacio.",
    frase: "La copia de seguridad no se pudo guardar; la está atendiendo Citadent.",
  },
];

const numero = (v: string) => v.split(".").reduce((n, x) => n * 1000 + (Number(x) || 0), 0);

export const conocidaDe = (f: { tipo: string; codigo: string; ruta: string }): Conocida | undefined =>
  CONOCIDAS.find((c) => c.tipo === f.tipo && (!c.codigo || c.codigo.test(f.codigo)) && (!c.ruta || c.ruta === f.ruta));

/** La versión instalada ya la corrige y la falla anotada es de antes. */
export const yaCorregida = (c: Conocida | undefined, anotadaEn: string, instalada: string): boolean =>
  Boolean(c?.desde) && numero(instalada) >= numero(c!.desde!) && numero(anotadaEn) < numero(c!.desde!);
