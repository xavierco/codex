/** Datos técnicos para una solicitud. Salen de listas propias: nunca se copia la ruta ni el User-Agent tal cual. */
import paquete from "../../../package.json";

export type Contexto = { pantalla?: string; navegador?: string; error?: string };

const PANTALLAS: [RegExp, string][] = [
  [/^\/$/, "Agenda"],
  [/^\/manana/, "Tu mañana"],
  [/^\/seguimiento/, "Seguimiento"],
  [/^\/citas/, "Cita"],
  [/^\/pacientes\/importar/, "Importar pacientes"],
  [/^\/pacientes\/nuevo/, "Nuevo paciente"],
  [/^\/pacientes\/[^/]+\/(odontograma|periodontograma|archivos|consentimientos|editar|evolucion)/, "Ficha de paciente"],
  [/^\/pacientes\/[^/]+/, "Ficha de paciente"],
  [/^\/pacientes/, "Pacientes"],
  [/^\/caja\/gastos/, "Gastos y compras"],
  [/^\/caja\/cobrar/, "Nuevo cobro"],
  [/^\/caja/, "Caja"],
  [/^\/papeleo/, "Papeleo"],
  [/^\/reportes/, "Reportes"],
  [/^\/remisiones/, "Remisiones"],
  [/^\/usuarios/, "Usuarios"],
  [/^\/ajustes/, "Ajustes"],
];
const NAVEGADORES: [RegExp, string][] = [
  [/Edg\w*\/(\d+)/, "Edge"],
  [/OPR\/(\d+)/, "Opera"],
  [/SamsungBrowser\/(\d+)/, "Samsung Internet"],
  [/(?:Firefox|FxiOS)\/(\d+)/, "Firefox"],
  [/(?:Chrome|CriOS)\/(\d+)/, "Chrome"],
  [/Version\/(\d+)[^)]*Safari/, "Safari"],
];
const SISTEMAS: [RegExp, string][] = [[/Android/, "Android"], [/iPhone|iPad/, "iOS"], [/Windows/, "Windows"], [/Mac OS X/, "Mac"], [/Linux/, "Linux"]];

export function contextoDe(ruta: unknown, userAgent: string | null, codigo?: unknown): Contexto {
  // Solo el código de la pantalla de error (número de Next o nombre del error), nunca un mensaje.
  const error = typeof codigo === "string" && /^(\d{1,10}|[A-Za-z]{0,30}Error)$/.test(codigo) ? codigo : undefined;
  const pantalla = typeof ruta === "string" ? PANTALLAS.find(([r]) => r.test(ruta))?.[1] : undefined;
  let navegador: string | undefined;
  for (const [r, nombre] of NAVEGADORES) {
    const version = userAgent?.match(r)?.[1];
    if (!version) continue;
    const sistema = SISTEMAS.find(([s]) => s.test(userAgent!))?.[1];
    navegador = `${nombre} ${version.slice(0, 4)}${sistema ? ` (${sistema})` : ""}`;
    break;
  }
  return { pantalla, navegador, error };
}

const hora = () => new Intl.DateTimeFormat("es-VE", { timeZone: "America/Caracas", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());

export const cabecera = ({ pantalla, navegador, error }: Contexto) =>
  [pantalla && `Chat abierto en: ${pantalla}`, navegador && `Navegador: ${navegador}`, `Citadent ${paquete.version}`, `Hora: ${hora()}`, error && `Último error: ${error}`].filter(Boolean).join(" · ");
