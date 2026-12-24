"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { paperPageAction, subirPapelAction } from "@/app/actions";
import Icon from "@/components/Icon";
import { esVersionVieja } from "@/components/VersionNueva";

const LADO = 2200; // px del lado largo: unos 190 ppp en una hoja carta, suficiente para letra manuscrita
const MAX_BYTES = 8 * 1024 * 1024;
const ESPERAS = [1500, 4000];
// Con PDF y Excel en la lista, Chrome de Android y Safari siguen ofreciendo la cámara mientras haya un tipo de imagen.
const ACEPTA = "image/jpeg,image/png,image/webp,application/pdf,.xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel";
/** Solo para pintarla en pantalla: el servidor lo decide por el contenido. */
const esExcel = (archivo: File) => /\.xlsx?$/i.test(archivo.name);

type Hoja = { id: number; original: File; giro: number; foto: Blob; url: string };

/** Reduce, endereza según la cámara, gira y recodifica en JPEG (al recodificar se pierden el GPS y demás metadatos). */
async function preparar(original: Blob, giro: number): Promise<Blob> {
  const imagen = await createImageBitmap(original, { imageOrientation: "from-image" });
  const escala = Math.min(1, LADO / Math.max(imagen.width, imagen.height));
  const [w, h] = [Math.round(imagen.width * escala), Math.round(imagen.height * escala)];
  const lienzo = document.createElement("canvas");
  [lienzo.width, lienzo.height] = giro % 180 ? [h, w] : [w, h];
  const dibujo = lienzo.getContext("2d")!;
  dibujo.fillStyle = "#fff";
  dibujo.fillRect(0, 0, lienzo.width, lienzo.height);
  dibujo.translate(lienzo.width / 2, lienzo.height / 2);
  dibujo.rotate((giro * Math.PI) / 180);
  dibujo.drawImage(imagen, -w / 2, -h / 2, w, h);
  imagen.close();
  const foto = await new Promise<Blob | null>((listo) => lienzo.toBlob(listo, "image/jpeg", 0.82));
  if (!foto) throw new Error("sin foto");
  return foto;
}

const aleatorio = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");

/** `entrega`: la asistente sube y no ve nada después: se queda aquí con la confirmación. */
export default function PaperCapture({ patientId, maximo, entrega = false }: { patientId: string; maximo: number; entrega?: boolean }) {
  const enviar = entrega ? subirPapelAction : paperPageAction;
  const [hecho, setHecho] = useState("");
  const router = useRouter();
  const [hojas, setHojas] = useState<Hoja[]>([]);
  const [titulo, setTitulo] = useState("");
  const [fecha, setFecha] = useState("");
  const [subidas, setSubidas] = useState(0);
  const [guardando, setGuardando] = useState(false);
  const [cortado, setCortado] = useState(false);
  const [aviso, setAviso] = useState("");
  const [encima, setEncima] = useState(false); // arrastrando archivos sobre el recuadro
  const documento = useRef("");
  const siguiente = useRef(0);
  const repetir = useRef<number | null>(null);
  const selector = useRef<HTMLInputElement>(null);
  const fijas = guardando || cortado || subidas > 0; // si ya se envió algo, no se cambia el orden

  useEffect(() => {
    if (!hojas.length) return;
    const antes = (e: BeforeUnloadEvent) => e.preventDefault();
    const enlace = (e: MouseEvent) => {
      if ((e.target as Element).closest("a[href]") && !confirm("Hay hojas sin guardar. ¿Salir y perderlas?")) e.preventDefault();
    };
    window.addEventListener("beforeunload", antes);
    document.addEventListener("click", enlace, true);
    return () => {
      window.removeEventListener("beforeunload", antes);
      document.removeEventListener("click", enlace, true);
    };
  }, [hojas.length]);

  async function nueva(original: File, giro = 0): Promise<Hoja> {
    const foto = esExcel(original) || original.type === "application/pdf" ? original : await preparar(original, giro);
    return { id: ++siguiente.current, original, giro, foto, url: URL.createObjectURL(foto) };
  }

  const elegidos = (event: ChangeEvent<HTMLInputElement>) => {
    const archivos = [...(event.target.files ?? [])];
    event.target.value = "";
    void agregar(archivos);
  };

  /** Soltar archivos en el recuadro. Siempre se frena: si no, el navegador abre el archivo y se pierde lo tomado. */
  function soltar(event: DragEvent) {
    event.preventDefault();
    setEncima(false);
    if (fijas) return;
    repetir.current = null;
    void agregar([...event.dataTransfer.files]);
  }

  async function agregar(archivos: File[]) {
    const sitio = repetir.current;
    repetir.current = null;
    setAviso("");
    setHecho("");
    const listas: Hoja[] = [];
    for (const archivo of archivos) {
      try {
        const hoja = await nueva(archivo);
        if (hoja.foto.size > MAX_BYTES) setAviso(`«${archivo.name}» supera los 8 MB.`);
        else listas.push(hoja);
      } catch {
        setAviso(`No se pudo leer «${archivo.name}». Usa una foto JPG o PNG, un PDF o un Excel (.xlsx o .xls).`);
      }
    }
    if (!listas.length) return;
    setHojas((todas) => {
      const nuevas = sitio === null ? [...todas, ...listas] : todas.flatMap((h) => (h.id === sitio ? listas : [h]));
      if (nuevas.length > maximo) setAviso(`Un documento admite hasta ${maximo} hojas.`);
      return nuevas.slice(0, maximo);
    });
  }

  async function girar(hoja: Hoja) {
    const nuevaHoja = { ...(await nueva(hoja.original, (hoja.giro + 90) % 360)), id: hoja.id };
    setHojas((todas) => todas.map((h) => (h.id === hoja.id ? nuevaHoja : h)));
  }
  const mover = (i: number, paso: number) =>
    setHojas((todas) => {
      const copia = [...todas];
      [copia[i], copia[i + paso]] = [copia[i + paso], copia[i]];
      return copia;
    });

  /** Sube de a una; si se corta, reintenta y, si no, se queda donde iba con todas las fotos. */
  async function guardar() {
    documento.current ||= aleatorio();
    setGuardando(true);
    setAviso("");
    for (let i = subidas; i < hojas.length; i++) {
      const datos = new FormData();
      for (const [k, v] of Object.entries({ doc: documento.current, page: i + 1, total: hojas.length, title: titulo, date: fecha })) datos.set(k, String(v));
      const { original, foto } = hojas[i];
      datos.set("file", foto, esExcel(original) ? original.name : foto.type === "application/pdf" ? "hoja.pdf" : "hoja.jpg");
      let resultado: { ok?: string; error?: string } | null = null;
      for (let intento = 0; !resultado; intento++) {
        try {
          resultado = await enviar(patientId, datos);
        } catch (e) {
          if (esVersionVieja(e)) resultado = { error: "Hay una versión nueva de Citadent y las hojas sin guardar no se pueden enviar: pulsa «Actualizar» y vuelve a elegirlas." };
          else if (intento >= ESPERAS.length) break;
          if (!resultado) await new Promise((r) => setTimeout(r, ESPERAS[intento]));
        }
      }
      if (!resultado?.ok) {
        if (!resultado) setCortado(true);
        setAviso(resultado?.error ?? `Se cortó la conexión en la hoja ${i + 1} de ${hojas.length}. Los archivos siguen aquí: pulsa «Reintentar».`);
        setGuardando(false);
        return;
      }
      setSubidas(i + 1);
    }
    const destino = `/pacientes/${patientId}/papel/${documento.current}`;
    setHojas([]);
    if (!entrega) return router.push(destino);
    setHecho(`Guardado: ${hojas.length} ${hojas.length === 1 ? "hoja" : "hojas"}.`);
    setSubidas(0); setCortado(false); setGuardando(false); setTitulo(""); setFecha("");
    documento.current = "";
    router.refresh();
  }

  return (
    <div className={encima ? "card stack soltando" : "card stack"} onDrop={soltar}
      onDragOver={(e) => { e.preventDefault(); setEncima(!fijas); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setEncima(false); }}>
      <input ref={selector} type="file" accept={ACEPTA} multiple hidden onChange={elegidos} data-elegir />
      {!fijas && (
        <button type="button" className={hojas.length ? "button" : "button primary"} onClick={() => { repetir.current = null; selector.current!.click(); }}>
          Elegir fotos, PDF o Excel
        </button>
      )}
      {hojas.length > 0 && (
        <ol className="hojas">
          {hojas.map((h, i) => (
            <li key={h.id}>
              {esExcel(h.original)
                ? <span className="pdf"><Icon name="file" size={40} />Excel<span className="small muted adjunto">{h.original.name}</span></span>
                : h.foto.type === "application/pdf"
                ? <span className="pdf">PDF</span>
                // eslint-disable-next-line @next/next/no-img-element
                : <img src={h.url} alt={`Hoja ${i + 1}`} />}
              <span className="small muted">Hoja {i + 1}{i < subidas ? " · guardada" : ""}</span>
              {!fijas && (
                <span className="hoja-botones">
                  <button type="button" className="button ghost" disabled={i === 0} onClick={() => mover(i, -1)} aria-label={`Subir la hoja ${i + 1}`}>↑</button>
                  <button type="button" className="button ghost" disabled={i === hojas.length - 1} onClick={() => mover(i, 1)} aria-label={`Bajar la hoja ${i + 1}`}>↓</button>
                  {h.foto.type !== "application/pdf" && !esExcel(h.original) && <button type="button" className="button ghost" onClick={() => girar(h)}>Girar</button>}
                  <button type="button" className="button ghost" onClick={() => { repetir.current = h.id; selector.current!.click(); }}>Repetir</button>
                  <button type="button" className="button ghost" onClick={() => setHojas((t) => t.filter((x) => x.id !== h.id))}>Borrar</button>
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
      {hojas.length > 0 && (
        <>
          <div className="row">
            <label>Título (opcional) <input value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={120} disabled={fijas} placeholder="Historia 2019–2023" /></label>
            <label>Fecha (opcional) <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} disabled={fijas} /></label>
          </div>
          <button type="button" className="button primary" onClick={guardar} disabled={guardando}>
            {guardando ? `Guardando… ${subidas} de ${hojas.length}` : cortado || subidas ? "Reintentar" : `Guardar (${hojas.length} ${hojas.length === 1 ? "hoja" : "hojas"})`}
          </button>
        </>
      )}
      {aviso && <p className="notice error" role="alert">{aviso}</p>}
      {hecho && <p className="notice ok" role="status">{hecho}</p>}
    </div>
  );
}
