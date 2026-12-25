// Dibujos del periodontograma como texto SVG. Solo entran números validados y rótulos fijos: nada escrito por una persona.
import { Cara, Diente, Examen, cal, fmt, furcations, isRight, isUpper, margenVisto, Prefs, probed, ROMAN, screenSites, sev, Sitio, tendencia } from "./perio";

/* Coordenadas locales de un diente: x = 0 al centro, y = 0 en la línea amelocementaria, corona hacia +y, raíz hacia −y. */
const U = 4.6; // unidades por milímetro
export const FACE_H = 23 * U; // alto de la franja de dibujo
export const TW = 60; // ancho por diente
const GAP = 8; // separación de la línea media

function toothShape(t: number, f: Cara, tooth: Diente): string {
  const n = t % 10, up = isUpper(t), dist = isRight(t) ? -1 : 1;
  const w = n >= 6 ? (n === 8 ? 23 : 26) : n >= 4 ? 18 : n === 3 ? 18 : up ? (n === 1 ? 20 : 16) : 13;
  const h = (n === 3 ? 8.6 : n >= 6 ? 7 : 8) * U;
  const L = (n === 3 ? 13 : n >= 6 ? (n === 8 ? 10 : 12) : n >= 4 ? 12 : n === 1 && !up ? 11 : 12) * U;
  const c = w * 0.78;
  let edge: string;
  if (n === 3) edge = `L ${-w * 0.8} ${h * 0.72} L 0 ${h} L ${w * 0.8} ${h * 0.72}`;
  else if (n >= 6) edge = `L ${-w * 0.8} ${h * 0.88} Q ${-w * 0.5} ${h * 1.08} ${-w * 0.22} ${h * 0.86} L 0 ${h * 0.74} L ${w * 0.22} ${h * 0.86} Q ${w * 0.5} ${h * 1.08} ${w * 0.8} ${h * 0.88}`;
  else if (n >= 4) edge = `L ${-w * 0.75} ${h * 0.8} Q 0 ${h * 1.16} ${w * 0.75} ${h * 0.8}`;
  else edge = `L ${-w * 0.82} ${h * 0.94} Q ${-w * 0.75} ${h} ${-w * 0.55} ${h} L ${w * 0.55} ${h} Q ${w * 0.75} ${h} ${w * 0.82} ${h * 0.94}`;
  const crown = `M ${-c} 0 C ${-w * 1.08} ${h * 0.25} ${-w * 1.05} ${h * 0.55} ${-w * 0.93} ${h * 0.7} ${edge} L ${w * 0.93} ${h * 0.7} C ${w * 1.05} ${h * 0.55} ${w * 1.08} ${h * 0.25} ${c} 0 Z`;
  const tilt = dist * 3;
  const enamel = `fill="#fff" stroke="#6f86a3" stroke-width="1.3" stroke-linejoin="round"`;
  const root = `fill="#f6ecd9" stroke="#a8906a" stroke-width="1.2" stroke-linejoin="round"`;
  const cej = `<path d="M ${-c} 0 Q 0 3.2 ${c} 0" fill="none" stroke="#7a5c2e" stroke-width="1.6"/>`;

  if (tooth.missing) return `<g opacity=".55" fill="none" stroke="#8fa0b3" stroke-width="1.2" stroke-dasharray="3 3"><path d="${crown}"/></g><path d="M -9 -20 L 9 -4 M 9 -20 L -9 -4" stroke="#52667c" stroke-width="2.5" stroke-linecap="round"/>`;

  if (tooth.implant) {
    let screw = `<path d="M -10 -4 L 10 -4 L 6 ${-L + 8} Q 0 ${-L - 2} -6 ${-L + 8} Z" fill="#cfe3e1" stroke="#0f766e" stroke-width="1.4"/><rect x="-7" y="-4" width="14" height="6" fill="#0f766e"/>`;
    for (let y = -10; y > -L + 8; y -= 6) screw += `<path d="M -11 ${y} L 11 ${y - 3}" stroke="#0f766e" stroke-width="1.6"/>`;
    return `${screw}<path d="${crown}" ${enamel}/>`;
  }

  const one = (x0: number, x1: number, ax: number, len: number, attr = root) => {
    const half = (x1 - x0) / 2;
    return `<path d="M ${x0} 0 C ${x0 + half * 0.1} ${-len * 0.45} ${ax - half * 0.55} ${-len * 0.8} ${ax - 2} ${-len + 3} Q ${ax} ${-len} ${ax + 2} ${-len + 3} C ${ax + half * 0.55} ${-len * 0.8} ${x1 - half * 0.1} ${-len * 0.45} ${x1} 0 Z" ${attr}/>`;
  };
  let roots: string;
  if (n < 6) roots = one(-c, c, tilt, L);
  else {
    const trunk = 4 * U;
    // Dos raíces con tronco común hasta la furca.
    const two = (x0: number, x1: number) =>
      `<path d="M ${x0} 0 C ${x0} ${-trunk} ${x0 - 1} ${-L * 0.75} ${x0 * 0.55 + tilt} ${-L} Q ${x0 * 0.3 + tilt} ${-L * 0.8} -3 ${-trunk - 3} Q 0 ${-trunk - 7} 3 ${-trunk - 3} Q ${x1 * 0.3 + tilt} ${-L * 0.8} ${x1 * 0.55 + tilt} ${-L} C ${x1 + 1} ${-L * 0.75} ${x1} ${-trunk} ${x1} 0 Z" ${root}/>`;
    if (up && f === "v") roots = one(-7, 7, 0, L * 1.05, `fill="#ecdfc4" stroke="#a8906a" stroke-width="1"`) + two(-c, c);
    else if (up) roots = two(-c, c).replace("#f6ecd9", "#ecdfc4") + one(-10, 10, 0, L * 1.05);
    else roots = two(-c, c);
  }
  return `${roots}<path d="${crown}" ${enamel}/>${cej}`;
}

type Columna = { t: number; x: number };
type Opciones = { x: Examen; antes?: Examen; prefs: Prefs; uid: string; cursor?: Sitio; rotulos?: boolean };

const patterns = (uid: string) =>
  `<defs><pattern id="${uid}h1" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="4" fill="#ffdf94"/><line x1="0" y1="0" x2="0" y2="4" stroke="#8a5a00" stroke-width="1.4"/></pattern><pattern id="${uid}h2" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="4" fill="#e5675c"/><path d="M0 0L4 4M4 0L0 4" stroke="#7d150d" stroke-width="1"/></pattern></defs>`;

/** Franja de una cara (vestibular o lingual) para varios dientes. */
function faceDrawing(cols: Columna[], f: Cara, top: number, rootsUp: boolean, o: Opciones): string {
  const sgn = rootsUp ? 1 : -1;
  const cej = top + (rootsUp ? 13.5 : 9.5) * U;
  const y = (mm: number) => cej - sgn * Math.max(-9, Math.min(13.3, mm)) * U;
  const x1 = cols[0].x, x2 = cols[cols.length - 1].x + TW;
  let out = "";
  for (let mm = -3; mm <= 13; mm++)
    out += `<line x1="${x1}" x2="${x2}" y1="${y(mm)}" y2="${y(mm)}" stroke="${mm % 5 === 0 && mm ? "#b9c9dd" : "#e8eef6"}" stroke-width="${mm % 5 === 0 ? 1 : 0.7}"/>`;
  if (o.rotulos) for (const mm of [0, 5, 10]) out += `<text x="${x1 - 4}" y="${y(mm) + 3}" font-size="9" text-anchor="end" fill="#52667c">${mm}</text>`;
  for (const { t, x } of cols) out += `<g transform="translate(${x + TW / 2},${cej}) scale(1,${sgn})">${toothShape(t, f, o.x[t])}</g>`;

  // Margen gingival y bolsa: un trazo continuo que se corta en ausentes y sitios sin anotar.
  const lines = (source: Examen, styleM: string, styleB: string, fill: boolean) => {
    let margins = "", bases = "", areas = "", run: string[] = [], runBase: string[] = [];
    const flush = () => {
      if (run.length) {
        margins += `<polyline points="${run.join(" ")}" ${styleM}/>`;
        bases += `<polyline points="${runBase.join(" ")}" ${styleB}/>`;
        if (fill) areas += `<polygon points="${run.join(" ")} ${[...runBase].reverse().join(" ")}" fill="#3d7cf4" fill-opacity=".28"/>`;
      }
      run = []; runBase = [];
    };
    for (const { t, x } of cols) {
      const tooth = source[t];
      screenSites(t).forEach((i, k) => {
        const s = tooth[f][i];
        if (tooth.missing || o.x[t].missing || (!probed(s) && s.gm === null)) return flush();
        const px = x + 10 + k * 20, gm = s.gm ?? 0;
        for (const xx of k === 0 ? [x + 2, px] : k === 2 ? [px, x + TW - 2] : [px]) {
          run.push(`${xx},${y(gm)}`);
          runBase.push(`${xx},${y(gm + (s.pd ?? 0))}`);
        }
        if (fill && s.pd !== null && sev(s.pd)) {
          const a = y(gm), b = y(gm + s.pd);
          areas += `<rect x="${px - 7}" y="${Math.min(a, b)}" width="14" height="${Math.abs(b - a)}" rx="2" fill="url(#${o.uid}h${sev(s.pd)})" stroke="${sev(s.pd) === 2 ? "#b92d22" : "#8a5a00"}" stroke-width="1"/>`;
        }
      });
    }
    flush();
    return areas + bases + margins;
  };
  if (o.antes) out += lines(o.antes, `fill="none" stroke="#52667c" stroke-width="1.5" stroke-dasharray="1 3" stroke-linecap="round"`, `fill="none" stroke="#52667c" stroke-width="1.2" stroke-dasharray="5 3"`, false);
  out += lines(o.x, `fill="none" stroke="#d6336c" stroke-width="2.4" stroke-linejoin="round"`, `fill="none" stroke="#1d4ba8" stroke-width="1.4" stroke-linejoin="round"`, true);

  for (const { t, x } of cols) {
    const tooth = o.x[t];
    if (tooth.missing || tooth.implant) continue;
    for (const where of furcations(t)) {
      const grade = tooth.furc[where];
      if (!grade || (where === "v" ? f !== "v" : f !== "l")) continue;
      const fx = where === "m" ? (isRight(t) ? 15 : -15) : where === "d" ? (isRight(t) ? -15 : 15) : 0;
      const fy = cej - sgn * 4.6 * U;
      out += `<g><title>Furca ${ROMAN[grade]}</title><path d="M ${x + TW / 2 + fx - 7} ${fy - 6} h 14 l -7 12 z" fill="${grade === 3 ? "#5b21b6" : grade === 2 ? "#c4b5fd" : "#fff"}" stroke="#5b21b6" stroke-width="1.6"/><text x="${x + TW / 2 + fx + 10}" y="${fy + 4}" font-size="10" font-weight="700" fill="#5b21b6">${ROMAN[grade]}</text></g>`;
    }
  }
  return out;
}

/** Un diente y una cara, para el panel. */
export function unDiente(t: number, f: Cara, x: Examen, prefs: Prefs): string {
  const uid = `p${f}`;
  return `<svg viewBox="0 -1 ${TW} ${FACE_H}" aria-hidden="true">${patterns(uid)}${faceDrawing([{ t, x: 0 }], f, 0, isUpper(t) === (f === "v"), { x, prefs, uid })}</svg>`;
}

/** Gráfico de un grupo de dientes: valores, dibujo, números, dibujo, valores. Con «cursor» se puede tocar. */
export function bloque(teeth: number[], uid: string, opts: Omit<Opciones, "uid">): string {
  const up = isUpper(teeth[0]), LEFT = 46;
  let at = LEFT;
  const cols = teeth.map((t, k) => {
    if (k && isRight(teeth[k - 1]) && !isRight(t)) at += GAP;
    const col = { t, x: at };
    at += TW;
    return col;
  });
  const W = at + 2;
  const ROW = { marks: 28, cal: 16, gm: 16, pd: 20 };
  const rowsH = ROW.marks + ROW.cal + ROW.gm + ROW.pd, NUM = 30;
  const o: Opciones = { ...opts, uid, rotulos: true };
  let out = patterns(uid), hits = "";
  const text = (x: number, y: number, s: string | number, size = 11, extra = 'fill="#102a43"') => `<text x="${x}" y="${y}" font-size="${size}" text-anchor="middle" ${extra}>${s}</text>`;

  const rows = (f: Cara, top: number, mirrored: boolean) => {
    const seq = mirrored ? (["pd", "gm", "cal", "marks"] as const) : (["marks", "cal", "gm", "pd"] as const);
    let y = top;
    for (const row of seq) {
      const h = ROW[row], mid = y + h / 2 + 4;
      out += `<text x="${LEFT - 6}" y="${mid}" font-size="10" font-weight="700" text-anchor="end" fill="#52667c">${{ pd: "PS", gm: "MG", cal: "NI", marks: "S Su P" }[row]}</text>`;
      out += `<line x1="${LEFT}" x2="${W - 2}" y1="${y}" y2="${y}" stroke="#e2eaf3"/>`;
      for (const { t, x } of cols) {
        const tooth = opts.x[t];
        if (tooth.missing) continue;
        screenSites(t).forEach((i, k) => {
          const s = tooth[f][i], px = x + 10 + k * 20, ni = cal(tooth, s);
          if (row === "pd" && s.pd !== null) {
            const level = sev(s.pd);
            if (level === 1) out += `<rect x="${px - 9}" y="${y + 2}" width="18" height="16" rx="3" fill="#ffdf94" stroke="#5c3a00" stroke-width="1.2"/>`;
            if (level === 2) out += `<circle cx="${px}" cy="${y + 10}" r="10" fill="#b92d22"/>`;
            out += text(px, mid, s.pd, 13, `font-weight="700" fill="${level === 2 ? "#fff" : level ? "#5c3a00" : "#102a43"}"`);
            const antes = opts.antes && !opts.antes[t].missing ? opts.antes[t][f][i] : null;
            if (antes && probed(antes)) {
              const cambio = tendencia(opts.antes![t], antes, tooth, s);
              if (cambio) out += `<path d="M ${px + 3} ${cambio > 0 ? y + 6 : y} h 8 l -4 ${cambio > 0 ? -6 : 6} z" fill="${cambio > 0 ? "#b92d22" : "#14704a"}" stroke="#fff" stroke-width=".8"><title>${cambio > 0 ? "Empeoró" : "Mejoró"}</title></path>`;
            }
          }
          if (row === "gm" && s.gm !== null) out += text(px, mid, s.gm === 0 ? "0" : margenVisto(s.gm, opts.prefs).replace("+", ""), 11);
          if (row === "cal" && ni) out += text(px, mid, fmt(ni.v) + (ni.estimado ? "*" : ""), 11, ni.estimado ? 'fill="#6b7a8d" font-style="italic"' : 'fill="#1d4ba8" font-weight="600"');
          if (row === "marks") {
            if (s.b) out += `<circle cx="${px}" cy="${y + 5}" r="3.6" fill="#b92d22"/>`;
            if (s.su) out += `<path d="M ${px} ${y + 10} l 4.5 7.5 h -9 z" fill="#8a5a00"/>`;
            if (s.p) out += `<rect x="${px - 3.5}" y="${y + 19}" width="7" height="7" fill="#1d4ba8"/>`;
          }
        });
      }
      y += h;
    }
  };

  // Superior: vestibular arriba. Inferior: lingual arriba. Las coronas quedan enfrentadas.
  const topFace: Cara = up ? "v" : "l", botFace: Cara = up ? "l" : "v";
  const yDraw1 = rowsH, yNum = yDraw1 + FACE_H, yDraw2 = yNum + NUM, yRows2 = yDraw2 + FACE_H, H = yRows2 + rowsH + 2;

  const c = opts.cursor;
  if (c && teeth.includes(c.t)) {
    const col = cols.find((k) => k.t === c.t)!;
    const top = c.f === topFace ? 0 : yNum + NUM;
    const sx = col.x + screenSites(c.t).indexOf(c.i) * 20;
    out += `<rect x="${col.x}" y="0" width="${TW}" height="${H}" rx="10" fill="#e8f0fe"/><rect x="${sx + 0.5}" y="${top + 1}" width="19" height="${rowsH + FACE_H - 2}" rx="6" fill="#cfe0fd" stroke="#2a5fd1" stroke-width="1.6"/>`;
  }
  rows(topFace, 0, false);
  out += faceDrawing(cols, topFace, yDraw1, true, o);
  rows(botFace, yRows2, true);
  out += faceDrawing(cols, botFace, yDraw2, false, o);
  for (const [f, y] of [[topFace, yDraw1 + 10], [botFace, yRows2 - 4]] as const)
    out += `<text x="4" y="${y}" font-size="10" font-weight="700" fill="#2a5fd1">${f === "v" ? "Vest." : up ? "Palat." : "Ling."}</text>`;

  for (const { t, x } of cols) {
    const tooth = opts.x[t], on = c?.t === t;
    const extra = [tooth.implant && "Imp", tooth.mob && `Mov ${tooth.mob}`, tooth.missing && "Ausente"].filter(Boolean).join(" ");
    out += `<g class="num" data-tooth="${t}"${c ? ` tabindex="0" role="button" aria-label="Diente ${t}${extra ? `, ${extra}` : ""}"` : ""}><rect x="${x + 12}" y="${yNum + 3}" width="36" height="${extra ? 15 : 22}" rx="8" fill="${on ? "#2a5fd1" : "#f3f6fd"}"/>${text(x + 30, yNum + (extra ? 15 : 19), t, extra ? 12 : 13, `font-weight="700" fill="${on ? "#fff" : "#102a43"}"`)}${extra ? text(x + 30, yNum + 27, extra, 9, 'fill="#52667c" font-weight="600"') : ""}</g>`;
    if (c && !tooth.missing) screenSites(t).forEach((i, k) => {
      for (const [f, y] of [[topFace, 0], [botFace, yDraw2]] as const)
        hits += `<rect class="hit" data-t="${t}" data-f="${f}" data-i="${i}" x="${x + k * 20}" y="${y}" width="20" height="${rowsH + FACE_H}"/>`;
    });
  }
  const name = `${up ? "Arcada superior" : "Arcada inferior"}, dientes ${teeth[0]} a ${teeth[teeth.length - 1]}`;
  return `<svg class="perio-grafico" viewBox="0 0 ${W} ${H}"${c ? ` style="max-width:${W * 1.7}px"` : ""} role="group" aria-label="${name}">${out}${hits}</svg>`;
}
