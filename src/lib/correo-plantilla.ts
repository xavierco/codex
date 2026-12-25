/**
 * La plantilla de TODOS los correos: versión HTML (tablas y estilos en línea) y versión en texto. Nunca lleva el
 * contenido de un caso ni datos de pacientes. Todo lo variable va escapado.
 */
import { shortName } from "./messages";
import { saludoHora } from "./support/forma";

export type Carta = {
  /** Nombre completo de la cuenta; se saluda como en el resto de la app. */
  nombre: string;
  parrafos: string[];
  codigo?: string;
  /** Cómo se llama ese código; "código" si no se dice. */
  clave?: boolean;
  usuario?: string;
  /** Texto del botón. Solo sale si la instalación dice su dirección; los correos con código no llevan ninguno. */
  boton?: string;
  porQue: string;
};

const CONTACTO_PIE = "contacto.citadent@gmail.com";
const NUNCA = "Nunca te pediremos este código por teléfono ni por chat.";

/** La dirección propia de esta instalación (APP_ORIGIN), sin ruta ni parámetros; "" si no está o no es válida. */
export function direccionApp(): string {
  try {
    const url = new URL(process.env.APP_ORIGIN?.trim() ?? "");
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : "";
  } catch {
    return "";
  }
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** El número de solicitud no se parte en el guion al final de la línea (el guion sigue siendo el normal). */
const entero = (t: string) => t.replace(/\b\d{8}-\d+\b/g, '<span style="white-space:nowrap">$&</span>');

export function carta(c: Carta, ahora: Date = new Date()): { texto: string; html: string } {
  const nombre = shortName(c.nombre.replace(/\s+/g, " ").trim()).slice(0, 40);
  const saludo = `${saludoHora(ahora)}${nombre ? `, ${nombre}` : ""}:`;
  // Con código no hay ningún enlace.
  const base = c.codigo ? "" : direccionApp();
  const boton = base && c.boton ? { texto: c.boton, href: `${base}/#soporte` } : null;
  const parrafos = c.codigo ? [...c.parrafos, c.clave ? NUNCA.replace("este código", "esta clave") : NUNCA] : c.parrafos;
  const etiqueta = c.clave ? "Tu clave temporal es" : "Tu código es";

  const texto = [
    saludo,
    c.codigo && `${etiqueta}: ${c.codigo}`,
    c.usuario && `Tu usuario es: ${c.usuario}`,
    parrafos.join("\n\n"),
    boton && `${boton.texto}: ${boton.href}`,
    "Atentamente,\nEquipo de soporte de Citadent",
    `--\n${c.porQue}\nContacto: ${CONTACTO_PIE}\n${base ? `Privacidad: ${base}/privacidad` : "Privacidad: en la app, al pie de la página."}`,
  ].filter(Boolean).join("\n\n");

  const fuente = "font-family:'Segoe UI Variable Text','Segoe UI',system-ui,-apple-system,Roboto,Arial,sans-serif";
  const p = (t: string, extra = "") => `<p class="texto" style="margin:0 0 16px;${fuente};font-size:16px;line-height:1.5;color:#102a43;${extra}">${t}</p>`;
  const suave = (t: string) => `<p class="suave" style="margin:0 0 6px;${fuente};font-size:12px;line-height:1.5;color:#5f7389;">${t}</p>`;
  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Language" content="es">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>Citadent</title>
<style>
@media (max-width:480px){.celda{padding:22px 18px !important}.codigo{font-size:28px !important}}
@media (prefers-color-scheme:dark){.fondo{background:#0e1621 !important}.tarjeta{background:#172333 !important}.texto{color:#e8eef6 !important}.suave{color:#a7b7ca !important}.codigo{background:#0e1621 !important;color:#ffffff !important}.marca{color:#ffffff !important}}
</style>
</head>
<body class="fondo" style="margin:0;padding:0;background:#f3f6fd;">
<table role="presentation" class="fondo" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f3f6fd;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" class="tarjeta" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#ffffff;border-radius:18px;">
<tr><td class="celda" style="padding:32px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px;"><tr>
<td style="padding-right:12px;"><img src="cid:citadent-logo" width="48" height="48" alt="Citadent" style="display:block;border:0;border-radius:14px;${fuente};font-size:10px;color:#3d7cf4;"></td>
<td class="marca" style="${fuente};font-size:22px;font-weight:800;letter-spacing:-.02em;color:#14213d;">Cita<span style="color:#3d7cf4;">dent</span></td>
</tr></table>
${p(esc(saludo))}
${c.codigo ? `${p(etiqueta, "margin:0 0 6px;")}
<p class="codigo" style="margin:0 0 16px;padding:14px 8px;background:#e8f0fe;border-radius:14px;text-align:center;font-family:'SFMono-Regular',Consolas,'Liberation Mono',monospace;font-size:34px;font-weight:700;letter-spacing:3px;color:#102a43;-webkit-user-select:all;user-select:all;">${esc(c.codigo)}</p>` : ""}
${c.usuario ? p(`Tu usuario es: <strong>${esc(c.usuario)}</strong>`) : ""}
${parrafos.map((t) => p(entero(esc(t)))).join("\n")}
${boton ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 22px;"><tr><td style="border-radius:999px;background:#3d7cf4;"><a href="${esc(boton.href)}" style="display:inline-block;padding:13px 28px;${fuente};font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;">${esc(boton.texto)}</a></td></tr></table>` : ""}
${p("Atentamente,<br>Equipo de soporte de Citadent", "margin:8px 0 24px;")}
${suave(esc(c.porQue))}
${suave(`Contacto: ${CONTACTO_PIE}`)}
${suave(base ? `<a href="${esc(base)}/privacidad" style="color:#3d7cf4;">Privacidad</a>` : "Privacidad: en la app, al pie de la página.")}
</td></tr></table>
</td></tr></table>
</body>
</html>`;
  return { texto, html };
}
