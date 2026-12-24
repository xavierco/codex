// Funciones puras para ajustar el logo en el navegador. Sin dependencias ni canvas.

export type Box = { x: number; y: number; w: number; h: number };
export type Fit = { dx: number; dy: number; dw: number; dh: number };

/** Píxeles de contenido: transparentes (alpha < 12) o casi blancos opacos no cuentan. */
export function esContenido(r: number, g: number, b: number, a: number): boolean {
  if (a < 12) return false;
  if (a === 255 && r > 245 && g > 245 && b > 245) return false;
  return true;
}

/**
 * Caja de contenido de datos RGBA (4 bytes por píxel, fila a fila), con 4 % de margen.
 * Si no hay contenido devuelve la imagen completa.
 */
export function calcularCaja(datos: ArrayLike<number>, ancho: number, alto: number): Box {
  let minX = ancho;
  let minY = alto;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < alto; y++) {
    for (let x = 0; x < ancho; x++) {
      const i = (y * ancho + x) * 4;
      if (esContenido(datos[i], datos[i + 1], datos[i + 2], datos[i + 3])) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return { x: 0, y: 0, w: ancho, h: alto };
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  const mx = Math.round(w * 0.04);
  const my = Math.round(h * 0.04);
  const x0 = Math.max(0, minX - mx);
  const y0 = Math.max(0, minY - my);
  const x1 = Math.min(ancho, maxX + 1 + mx);
  const y1 = Math.min(alto, maxY + 1 + my);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Encaja la caja en el lienzo sin deformar, sin agrandar más de 2x y centrada. */
export function calcularEncaje(cajaW: number, cajaH: number, lienzoW: number, lienzoH: number): Fit {
  const escala = Math.min(lienzoW / cajaW, lienzoH / cajaH, 2);
  const dw = cajaW * escala;
  const dh = cajaH * escala;
  return { dx: (lienzoW - dw) / 2, dy: (lienzoH - dh) / 2, dw, dh };
}

export const LIENZO_W = 1200;
export const LIENZO_H = 440;
export const LIMITE_AJUSTE_BYTES = 380 * 1024;

/**
 * Tamaño del lienzo según la proporción de la caja recortada.
 * Horizontal: alto 440, ancho entre 440 y 1200. Vertical o cuadrado: 440 × 440.
 */
export function calcularLienzo(cajaW: number, cajaH: number): { w: number; h: number } {
  const r = cajaW / cajaH;
  if (r >= 1) return { w: Math.min(LIENZO_W, Math.max(440, Math.round(440 * r))), h: LIENZO_H };
  return { w: 440, h: 440 };
}
