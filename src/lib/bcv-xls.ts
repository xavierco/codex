/**
 * Lector mínimo de los archivos trimestrales del «Tipo de cambio de referencia» del BCV (Excel 97, .xls): un
 * contenedor OLE2 con un libro BIFF8, una hoja por día. Solo lee lo necesario: fecha valor y dólar (venta, Bs.).
 */
function libro(archivo: Buffer): Buffer {
  if (archivo.readUInt32LE(0) !== 0xe011cfd0) throw new Error("No es un archivo .xls");
  const tam = 1 << archivo.readUInt16LE(30);
  const sector = (n: number) => archivo.subarray((n + 1) * tam, (n + 2) * tam);
  const fat: number[] = [];
  for (let i = 0; i < Math.min(archivo.readUInt32LE(44), 109); i++) {
    const s = sector(archivo.readUInt32LE(76 + i * 4));
    for (let o = 0; o + 4 <= s.length; o += 4) fat.push(s.readUInt32LE(o));
  }
  const cadena = (s: number) => {
    const partes: Buffer[] = [];
    while (s < 0xfffffffa && partes.length <= fat.length) {
      partes.push(sector(s));
      s = fat[s];
    }
    return Buffer.concat(partes);
  };
  const indice = cadena(archivo.readUInt32LE(48));
  for (let o = 0; o + 128 <= indice.length; o += 128) {
    if (indice.toString("utf16le", o, o + 16) === "Workbook") return cadena(indice.readUInt32LE(o + 116)).subarray(0, indice.readUInt32LE(o + 120));
  }
  throw new Error("El .xls no tiene libro");
}

/** Los registros desde una posición: [tipo, datos, posición siguiente]. */
function* registros(b: Buffer, p = 0): Generator<[number, Buffer, number]> {
  while (p + 4 <= b.length) {
    const largo = b.readUInt16LE(p + 2);
    yield [b.readUInt16LE(p), b.subarray(p + 4, p + 4 + largo), p + 4 + largo];
    p += 4 + largo;
  }
}

/** La tabla de textos, que puede seguir en registros CONTINUE (0x3C). */
function textos(b: Buffer): string[] {
  for (const [tipo, datos, sigue] of registros(b)) {
    if (tipo !== 0xfc) continue;
    const partes = [datos];
    for (const [t, d] of registros(b, sigue)) {
      if (t !== 0x3c) break;
      partes.push(d);
    }
    const salida: string[] = [];
    let i = 0;
    let o = 8;
    const saltar = (n: number) => {
      while (n > 0 && i < partes.length) {
        if (o >= partes[i].length) [i, o] = [i + 1, 0];
        const paso = Math.min(n, partes[i].length - o);
        [o, n] = [o + paso, n - paso];
      }
    };
    for (let k = datos.readUInt32LE(4); k > 0; k--) {
      if (o >= partes[i].length) [i, o] = [i + 1, 0];
      let quedan = partes[i].readUInt16LE(o);
      const marcas = partes[i][o + 2];
      o += 3;
      const formatos = marcas & 8 ? partes[i].readUInt16LE((o += 2) - 2) : 0;
      const extra = marcas & 4 ? partes[i].readUInt32LE((o += 4) - 4) : 0;
      let ancho = marcas & 1 ? 2 : 1;
      let texto = "";
      while (quedan > 0) {
        if (o >= partes[i].length) [i, ancho, o] = [i + 1, partes[i + 1][0] & 1 ? 2 : 1, 1];
        const n = Math.min(quedan, Math.floor((partes[i].length - o) / ancho));
        texto += partes[i].toString(ancho === 2 ? "utf16le" : "latin1", o, o + n * ancho);
        [o, quedan] = [o + n * ancho, quedan - n];
      }
      saltar(formatos * 4 + extra);
      salida.push(texto);
    }
    return salida;
  }
  return [];
}

/** Número comprimido de Excel. */
function rk(v: number): number {
  const b = Buffer.alloc(8);
  b.writeUInt32LE((v & 0xfffffffc) >>> 0, 4);
  const n = v & 2 ? v >> 2 : b.readDoubleLE(0);
  return v & 1 ? n / 100 : n;
}

/** Fecha valor y tasa de venta del dólar de cada hoja. */
export function parseBcvXls(archivo: Buffer): { day: string; rate: string }[] {
  const b = libro(archivo);
  const tabla = textos(b);
  const hojas = [...registros(b)].filter(([tipo]) => tipo === 0x85).map(([, d]) => d.readUInt32LE(0));
  const salida: { day: string; rate: string }[] = [];
  for (const inicio of hojas) {
    const filas = new Map<number, (string | number)[]>();
    const poner = (d: Buffer, col: number, valor: string | number) => {
      const fila = filas.get(d.readUInt16LE(0)) ?? [];
      fila[col] = valor;
      filas.set(d.readUInt16LE(0), fila);
    };
    for (const [tipo, d] of registros(b, inicio)) {
      if (tipo === 0x0a) break;
      if (tipo === 0xfd) poner(d, d.readUInt16LE(2), tabla[d.readUInt32LE(6)]);
      else if (tipo === 0x203) poner(d, d.readUInt16LE(2), d.readDoubleLE(6));
      else if (tipo === 0x27e) poner(d, d.readUInt16LE(2), rk(d.readUInt32LE(6)));
      else if (tipo === 0xbd) for (let k = 0; k < (d.length - 6) / 6; k++) poner(d, d.readUInt16LE(2) + k, rk(d.readUInt32LE(6 + k * 6)));
    }
    let day = "";
    let venta = 0;
    for (const fila of filas.values()) {
      for (const celda of fila) {
        const f = typeof celda === "string" ? /Fecha Valor:\s*(\d{2})\/(\d{2})\/(\d{4})/.exec(celda) : null;
        if (f) day = `${f[3]}-${f[2]}-${f[1]}`;
      }
      // Columnas: B moneda, F compra en Bs., G venta en Bs. (la tasa de referencia).
      if (fila[1] === "USD" && typeof fila[6] === "number" && typeof fila[5] === "number" && fila[6] >= fila[5]) venta = fila[6];
    }
    if (day && venta > 0 && Number.isFinite(venta)) salida.push({ day, rate: venta.toFixed(8) });
  }
  return salida;
}
