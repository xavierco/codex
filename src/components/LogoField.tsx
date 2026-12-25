"use client";

import { ChangeEvent, useEffect, useRef, useState } from "react";
import { calcularCaja, calcularEncaje, calcularLienzo, LIMITE_AJUSTE_BYTES } from "@/lib/logo-fit";

// Mismo límite que el servidor (MAX_LOGO_BYTES = 400 * 1024).
const MAX_BYTES = 400 * 1024;
const ACCEPT = "image/png,image/jpeg,image/webp";
const TYPES = ["image/png", "image/jpeg", "image/webp"];

type Dims = { width: number; height: number };
type Adjusted = { file: File; url: string };

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), type, quality));
}

/** Recorta márgenes y centra la imagen en un lienzo 1200 × 440. Devuelve null si no se puede ajustar. */
async function ajustarImagen(file: File): Promise<File | null> {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") return null;
  const bitmap = await createImageBitmap(file);
  const w = bitmap.width;
  const h = bitmap.height;

  const probe = document.createElement("canvas");
  probe.width = w;
  probe.height = h;
  const pctx = probe.getContext("2d", { willReadFrequently: true });
  if (!pctx) return null;
  pctx.drawImage(bitmap, 0, 0);
  const datos = pctx.getImageData(0, 0, w, h).data;
  const caja = calcularCaja(datos, w, h);
  const lz = calcularLienzo(caja.w, caja.h);
  const enc = calcularEncaje(caja.w, caja.h, lz.w, lz.h);

  const render = (fondoBlanco: boolean): HTMLCanvasElement | null => {
    const c = document.createElement("canvas");
    c.width = lz.w;
    c.height = lz.h;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    if (fondoBlanco) {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, lz.w, lz.h);
    }
    ctx.drawImage(bitmap, caja.x, caja.y, caja.w, caja.h, enc.dx, enc.dy, enc.dw, enc.dh);
    return c;
  };

  const transparente = file.type === "image/png" || file.type === "image/webp";
  const pasos: Array<{ type: string; q?: number; blanco: boolean; ext: string }> = [
    { type: "image/png", blanco: !transparente, ext: "png" },
    { type: "image/webp", q: 0.9, blanco: false, ext: "webp" },
    { type: "image/jpeg", q: 0.85, blanco: true, ext: "jpg" },
  ];
  for (const paso of pasos) {
    const c = render(paso.blanco);
    if (!c) return null;
    const blob = await toBlob(c, paso.type, paso.q);
    if (!blob) continue;
    if (blob.size <= LIMITE_AJUSTE_BYTES || paso === pasos[pasos.length - 1]) {
      const base = file.name.replace(/\.[^.]+$/, "") || "logo";
      return new File([blob], `${base}-ajustado.${paso.ext}`, { type: paso.type });
    }
  }
  return null;
}

function setInputFile(input: HTMLInputElement | null, file: File) {
  if (!input) return;
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
}

export default function LogoField() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [dims, setDims] = useState<Dims | null>(null);
  const [adjusted, setAdjusted] = useState<Adjusted | null>(null);
  const [adjustFailed, setAdjustFailed] = useState(false);
  const [tooBig, setTooBig] = useState(false);

  // Libera las URLs de la original y de la ajustada por separado.
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  useEffect(() => () => { if (adjusted) URL.revokeObjectURL(adjusted.url); }, [adjusted]);

  async function onChange(event: ChangeEvent<HTMLInputElement>) {
    const next = event.currentTarget.files?.[0] ?? null;
    setDims(null);
    setAdjusted(null);
    setAdjustFailed(false);
    setTooBig(false);
    setFile(next);
    if (!next) {
      setUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(next);
    setUrl(objectUrl);
    if (TYPES.includes(next.type)) {
      const probe = new Image();
      probe.onload = () => setDims({ width: probe.naturalWidth, height: probe.naturalHeight });
      probe.src = objectUrl;
    }

    // Ajuste automático: si algo falla, se conserva el original.
    try {
      const out = await ajustarImagen(next);
      if (!out) {
        setAdjustFailed(true);
        return;
      }
      if (out.size > MAX_BYTES) {
        setTooBig(true);
        return;
      }
      setInputFile(inputRef.current, out);
      setAdjusted({ file: out, url: URL.createObjectURL(out) });
    } catch {
      setAdjustFailed(true);
    }
  }

  function usarOriginal() {
    if (!file) return;
    setInputFile(inputRef.current, file);
    setAdjusted(null);
  }

  const warnings: string[] = [];
  if (file) {
    if (!TYPES.includes(file.type)) warnings.push("Solo PNG, JPG o WebP.");
    if (file.size > MAX_BYTES) warnings.push("Pesa más de 400 KB: no se podrá subir. Comprímela.");
    if (tooBig) warnings.push("Pesa más de 400 KB: no se podrá subir. Comprímela.");
    if (dims) {
      const ratio = dims.width / dims.height;
      if (dims.width < 300) warnings.push("Se verá borrosa. Usa una imagen de al menos 300 px de ancho.");
      if (ratio > 6) warnings.push("Es muy alargada: quedará pequeña en el menú.");
      if (ratio < 0.5) warnings.push("Es muy alta: quedará pequeña en el menú. Prueba con una versión horizontal.");
    }
  }
  const previewUrl = adjusted?.url ?? url;

  return (
    <div className="logo-field stack">
      <label>
        Imagen del logo <input ref={inputRef} type="file" name="logo" accept={ACCEPT} required onChange={onChange} />
      </label>
      <p className="muted logo-guide">
        Súbela como la tengas: la ajustamos automáticamente. Mejor resultado: 600 × 220 px horizontal, PNG con fondo transparente.
      </p>
      {file && previewUrl && (
        <div className="logo-preview-wrap stack">
          {adjusted ? (
            <>
              <p className="logo-preview-title">Ajustamos tu imagen automáticamente (recortamos márgenes y la centramos)</p>
              <p className="logo-data muted">
                <button type="button" className="button ghost" onClick={usarOriginal}>Usar la original</button>
              </p>
            </>
          ) : (
            <p className="logo-preview-title">Así se verá en tu menú</p>
          )}
          <div className="logo-preview-box">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previewUrl} alt="Vista previa del logo" />
          </div>
          <p className="logo-data muted">
            {dims ? `Tu imagen: ${dims.width} × ${dims.height} px · ` : ""}
            {`${Math.max(1, Math.round(file.size / 1024))} KB`}
          </p>
        </div>
      )}
      {adjustFailed && <p className="notice warn" role="status">No pudimos ajustar la imagen en este navegador: se subirá la original.</p>}
      {warnings.map((text) => (
        <p key={text} className="notice warn" role="status">{text}</p>
      ))}
    </div>
  );
}
