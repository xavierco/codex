import { describe, expect, it } from "vitest";
import { calcularCaja, calcularEncaje, calcularLienzo, esContenido } from "@/lib/logo-fit";

// Construye datos RGBA de ancho x alto con todo transparente y pinta los píxeles dados.
function lienzo(ancho: number, alto: number, pinta: Array<[number, number, number, number, number, number]>) {
  const d = new Uint8ClampedArray(ancho * alto * 4);
  for (const [x, y, r, g, b, a] of pinta) {
    const i = (y * ancho + x) * 4;
    d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = a;
  }
  return d;
}

describe("esContenido", () => {
  it("ignora transparentes y casi blancos opacos", () => {
    expect(esContenido(0, 0, 0, 11)).toBe(false);
    expect(esContenido(0, 0, 0, 12)).toBe(true);
    expect(esContenido(250, 250, 250, 255)).toBe(false);
    expect(esContenido(250, 250, 250, 200)).toBe(true);
  });
});

describe("calcularCaja", () => {
  it("recorta a los píxeles con contenido más 4 % de margen", () => {
    // Contenido en x 10..19 (w=10), y 5..14 (h=10): margen 0.4 -> redondeo 0.
    const d = lienzo(40, 30, [[10, 5, 0, 0, 0, 255], [19, 14, 0, 0, 0, 255]]);
    expect(calcularCaja(d, 40, 30)).toEqual({ x: 10, y: 5, w: 10, h: 10 });
  });

  it("aplica margen y lo limita a los bordes", () => {
    // w=100, h=50 -> margen 4 px en x, 2 px en y: 104 x 52.
    const d = lienzo(200, 100, [[0, 0, 0, 0, 0, 255], [99, 49, 0, 0, 0, 255]]);
    expect(calcularCaja(d, 200, 100)).toEqual({ x: 0, y: 0, w: 104, h: 52 });
  });

  it("si todo está vacío no recorta", () => {
    const d = lienzo(20, 10, [[3, 3, 255, 255, 255, 255]]);
    expect(calcularCaja(d, 20, 10)).toEqual({ x: 0, y: 0, w: 20, h: 10 });
  });
});

describe("calcularEncaje", () => {
  it("encaja sin deformar y centra", () => {
    // 100x50 en 1200x440: escala min(12, 8.8, 2)=2 -> 200x100 centrado.
    expect(calcularEncaje(100, 50, 1200, 440)).toEqual({ dx: 500, dy: 170, dw: 200, dh: 100 });
  });

  it("reduce si la caja es grande", () => {
    // 2000x1000: escala min(0.6, 0.44)=0.44 -> 880x440.
    const r = calcularEncaje(2000, 1000, 1200, 440);
    expect(r.dw).toBeCloseTo(880);
    expect(r.dh).toBeCloseTo(440);
    expect(r.dx).toBeCloseTo(160);
    expect(r.dy).toBeCloseTo(0);
  });

  it("un cuadrado queda centrado", () => {
    // 100x100: escala min(4.4, 2)=2 -> 200x200.
    expect(calcularEncaje(100, 100, 1200, 440)).toEqual({ dx: 500, dy: 120, dw: 200, dh: 200 });
  });
});

// Círculo de radio 10 centrado en (20,20) sobre un lienzo de 40x40.
function circulo(fondo: [number, number, number, number], color: [number, number, number, number]) {
  const d = new Uint8ClampedArray(40 * 40 * 4);
  for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) {
    const dentro = (x - 19.5) ** 2 + (y - 19.5) ** 2 <= 100;
    const c = dentro ? color : fondo;
    const i = (y * 40 + x) * 4;
    d.set(c, i);
  }
  return d;
}

describe("formas y proporciones", () => {
  it("círculo sobre transparente: caja = círculo + 4 %", () => {
    const d = circulo([0, 0, 0, 0], [30, 90, 200, 255]);
    const caja = calcularCaja(d, 40, 40);
    expect(caja.w).toBeLessThan(40);
    expect(caja.h).toBeLessThan(40);
    expect(caja.x).toBeGreaterThan(0);
  });

  it("círculo sobre blanco: se recorta al círculo sin borrar su borde", () => {
    const d = circulo([255, 255, 255, 255], [30, 90, 200, 255]);
    const caja = calcularCaja(d, 40, 40);
    expect(caja.w).toBeLessThan(40);
    expect(caja.x).toBeGreaterThan(0);
  });

  it("cuadrado con margen", () => {
    const d = lienzo(30, 30, [[5, 5, 0, 0, 0, 255], [14, 14, 0, 0, 0, 255]]);
    expect(calcularCaja(d, 30, 30)).toEqual({ x: 5, y: 5, w: 10, h: 10 });
  });

  it("rectángulo ancho 3:1 se encaja centrado sin deformar", () => {
    const r = calcularEncaje(300, 100, 1200, 440);
    expect(r.dw / r.dh).toBeCloseTo(3);
    expect(r.dx).toBeCloseTo((1200 - r.dw) / 2);
    expect(r.dy).toBeCloseTo((440 - r.dh) / 2);
  });

  it("proporciones 1:3 y 6:1 mantienen la relación", () => {
    const tall = calcularEncaje(100, 300, 440, 440);
    expect(tall.dw / tall.dh).toBeCloseTo(1 / 3);
    const wide = calcularEncaje(600, 100, 1200, 440);
    expect(wide.dw / wide.dh).toBeCloseTo(6);
  });

  it("imagen toda blanca o vacía no recorta", () => {
    const blanca = lienzo(12, 8, Array.from({ length: 96 }, (_, i) => [i % 12, Math.floor(i / 12), 255, 255, 255, 255] as [number, number, number, number, number, number]));
    expect(calcularCaja(blanca, 12, 8)).toEqual({ x: 0, y: 0, w: 12, h: 8 });
    expect(calcularCaja(lienzo(12, 8, []), 12, 8)).toEqual({ x: 0, y: 0, w: 12, h: 8 });
  });

  it("lienzo: horizontal con alto 440; cuadrado y vertical 440×440", () => {
    expect(calcularLienzo(300, 100)).toEqual({ w: 1200, h: 440 });
    expect(calcularLienzo(100, 100)).toEqual({ w: 440, h: 440 });
    expect(calcularLienzo(100, 300)).toEqual({ w: 440, h: 440 });
  });
});
