import { afterEach, describe, expect, it, vi } from "vitest";
import { LOGO_PNG } from "@/lib/correo-logo";
import { carta, direccionApp } from "@/lib/correo-plantilla";
import { enviarCorreo } from "@/lib/mail";

const TARDE = new Date("2026-12-24T19:00:00Z"); // 15:00 en Caracas
const aviso = { nombre: "Ana Pérez", parrafos: ["Ya tenemos una respuesta."], boton: "Ver la respuesta", porQue: "Porque abriste una solicitud." };
afterEach(() => {
  delete process.env.APP_ORIGIN;
  delete process.env.RESEND_API_KEY;
  vi.unstubAllGlobals();
});

describe("plantilla de correo", () => {
  it("saludo formal por nombre y hora, cierre, pie y versión en texto", () => {
    process.env.APP_ORIGIN = "http://100.64.0.1:3001/";
    const { texto, html } = carta(aviso, TARDE);
    expect(texto).toBe(
      "Buenas tardes, Ana:\n\nYa tenemos una respuesta.\n\nVer la respuesta: http://100.64.0.1:3001/#soporte\n\nAtentamente,\nEquipo de soporte de Citadent\n\n--\nPorque abriste una solicitud.\nContacto: contacto.citadent@gmail.com\nPrivacidad: http://100.64.0.1:3001/privacidad",
    );
    expect(html).toContain('<html lang="es">');
    expect(html).toContain("max-width:600px");
    expect(html).toContain("prefers-color-scheme:dark");
    expect(html).toContain('<img src="cid:citadent-logo" width="48" height="48" alt="Citadent"');
    expect(html).toContain('href="http://100.64.0.1:3001/#soporte"');
    expect(html).not.toMatch(/\?[a-z]+=|utm_|<script|<link|url\(/i); // sin seguimiento ni nada remoto
    expect(carta({ ...aviso, nombre: "Dra. Ana Pérez" }, new Date("2026-12-24T13:00:00Z")).texto).toMatch(/^Buenos días, Dra\. Ana:/);
    expect(carta({ ...aviso, nombre: "" }, new Date("2026-12-25T01:00:00Z")).texto).toMatch(/^Buenas noches:/);
  });

  it("el número de solicitud no se parte al final de la línea, y el guion sigue siendo el normal", () => {
    const { texto, html } = carta({ ...aviso, parrafos: ["Tu solicitud n.º 20261224-1 tiene respuesta."] }, TARDE);
    expect(html).toContain('<span style="white-space:nowrap">20261224-1</span>');
    expect(texto).toContain("n.º 20261224-1 tiene");
    expect(texto).not.toContain("<span");
  });

  it("el nombre y lo demás van escapados", () => {
    const { html } = carta({ ...aviso, nombre: '<img/src=x/onerror=y>"&', usuario: "a<b" }, TARDE);
    expect(html).not.toContain("<img/src=x");
    expect(html).toContain("&#60;img/src=x/onerror=y&#62;&#34;&#38;");
    expect(html).toContain("a&#60;b");
  });

  it.each(["", "no es una dirección", "javascript:alert(1)", "ftp://x"])("sin dirección válida («%s») no hay botón ni enlaces", (valor) => {
    process.env.APP_ORIGIN = valor;
    expect(direccionApp()).toBe("");
    const { texto, html } = carta(aviso, TARDE);
    expect(html).not.toContain("<a ");
    expect(texto).not.toMatch(/https?:|Ver la respuesta:/);
    expect(texto).toContain("Privacidad: en la app");
  });

  it("con código: grande y copiable, con usuario, y sin botón ni enlace aunque haya dirección", () => {
    process.env.APP_ORIGIN = "https://demo.ejemplo.test";
    const { texto, html } = carta({ nombre: "Ana", codigo: "ABCD-2345", usuario: "ana", boton: "No", parrafos: ["Vence en 15 minutos y sirve una sola vez."], porQue: "Porque lo pediste." }, TARDE);
    for (const t of [texto, html]) {
      expect(t).toContain("Tu código es");
      expect(t).toContain("ABCD-2345");
      expect(t).toContain("15 minutos");
      expect(t).toContain("Nunca te pediremos este código por teléfono ni por chat.");
      expect(t).not.toMatch(/https?:\/\/|<a |soporte#|#soporte/);
    }
    expect(html).toContain("user-select:all");
  });

  it("se manda con el logo incrustado, el texto y el idioma", async () => {
    process.env.RESEND_API_KEY = "clave-ficticia";
    const pedir = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", pedir);
    expect(await enviarCorreo({ para: "a@ejemplo.test", asunto: "x", ...carta(aviso, TARDE), idempotencia: "uno" })).toBe(true);
    const enviado = JSON.parse((pedir.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(enviado.headers).toEqual({ "Content-Language": "es" });
    expect(enviado.attachments).toEqual([{ filename: "citadent.png", content: LOGO_PNG, content_id: "citadent-logo" }]);
    expect(enviado.text).toContain("Atentamente");
    expect(Buffer.from(LOGO_PNG, "base64").subarray(1, 4).toString()).toBe("PNG");
  });
});
