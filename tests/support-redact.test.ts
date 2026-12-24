import { describe, expect, it } from "vitest";
import { redact } from "@/lib/support/redact";
import { buscarRespuesta } from "@/lib/support/kb";

const M = "[dato oculto]";

describe("redact (datos ficticios)", () => {
  it("oculta cédulas y documentos", () => {
    expect(redact("Cédula V-12345678")).toBe(`Cédula ${M}`);
    expect(redact("RIF J-123456789")).toBe(`RIF ${M}`);
    expect(redact("doc E-12.345.678")).toBe(`doc ${M}`);
    expect(redact("cédula 12.345.678")).toBe(`cédula ${M}`);
    expect(redact("cédula 1234567")).toBe(`cédula ${M}`);
  });

  it("oculta teléfonos con o sin prefijo y separadores", () => {
    expect(redact("llama al 0414-123 4567")).toBe(`llama al ${M}`);
    expect(redact("0212 555 0101")).toBe(`${M}`);
    expect(redact("+58 414 123 4567")).toBe(M);
    expect(redact("+57 300 123 4567 gracias")).toBe(`${M} gracias`);
    expect(redact("04141234567")).toBe(M);
  });

  it("oculta correos y secuencias largas de dígitos", () => {
    expect(redact("escribe a paciente.ficticio@correo-ejemplo.com")).toBe(`escribe a ${M}`);
    expect(redact("código 98765432109")).toBe(`código ${M}`);
  });

  it("deja intactos números cortos y texto normal", () => {
    expect(redact("tengo 3 citas a las 10:30")).toBe("tengo 3 citas a las 10:30");
  });

  it("recorta a 1000 caracteres", () => {
    expect(redact("a".repeat(1500)).length).toBe(1000);
  });
});

describe("buscarRespuesta", () => {
  it("encuentra las guías de preguntas comunes", () => {
    const agendar = buscarRespuesta("¿Cómo agendo una cita?");
    expect(agendar.confianza).toBe("alta");
    expect(agendar.ids).toContain("agendar");

    const tema = buscarRespuesta("¿Cómo cambio el tema a azul?");
    expect(tema.ids[0]).toBe("tema");

    const clave = buscarRespuesta("Olvidé mi contraseña");
    expect(clave.ids[0]).toBe("contrasena");
  });

  it("devuelve confianza baja para una pregunta sin relación", () => {
    const r = buscarRespuesta("el gato vuela sobre la luna morada");
    expect(r.confianza).toBe("baja");
    expect(r.ids).toEqual([]);
    expect(r.respuesta).toContain("No tengo una respuesta clara");
  });
});
