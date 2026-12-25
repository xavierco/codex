/**
 * IP del visitante que el cliente no pueda falsificar. Next respeta el X-Forwarded-For que mande el
 * navegador, así que sin proxy se usa la IP de la conexión: al arrancar se anota en cada petición en una
 * cabecera de nombre aleatorio. Detrás de un proxy (SUPPORT_PUBLIC_TRUST_PROXY="true") vale la última
 * entrada de X-Forwarded-For, que es la que escribe el proxy.
 */
import { randomUUID } from "node:crypto";
import http from "node:http";
import { isIPv4, isIPv6 } from "node:net";

const holder = globalThis as unknown as { __cabeceraIp?: string };

/** Se llama una vez al arrancar el servidor. */
export function marcarIpReal() {
  if (holder.__cabeceraIp) return;
  const cabecera = (holder.__cabeceraIp = `x-ip-${randomUUID()}`);
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (this: http.Server, evento: string, ...args: unknown[]) {
    if (evento === "request") {
      const req = args[0] as http.IncomingMessage;
      req.headers[cabecera] = req.socket.remoteAddress ?? "";
    }
    return Reflect.apply(emit, this, [evento, ...args]) as boolean;
  } as typeof emit;
}

/** IPv4 tal cual; en IPv6 solo el prefijo /64, para que no baste con cambiar de dirección. */
function normalizarIp(ip: string): string {
  const v = ip.trim().toLowerCase().replace(/^::ffff:(?=\d+\.)/, "").split("%")[0];
  if (isIPv4(v)) return v;
  if (!isIPv6(v)) return "desconocida";
  const [ini, fin] = v.split("::");
  const a = ini ? ini.split(":") : [];
  const b = fin ? fin.split(":") : [];
  const grupos = fin === undefined ? a : [...a, ...Array<string>(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return grupos.slice(0, 4).map((g) => Number.parseInt(g, 16).toString(16)).join(":");
}

/** Si no se puede saber, todos comparten «desconocida» (falla hacia el lado seguro). */
export function ipDeVisitante(headers: { get(name: string): string | null }): string {
  if (process.env.SUPPORT_PUBLIC_TRUST_PROXY === "true") return normalizarIp(headers.get("x-forwarded-for")?.split(",").pop() ?? "");
  return normalizarIp((holder.__cabeceraIp && headers.get(holder.__cabeceraIp)) || "");
}
