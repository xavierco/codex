/**
 * Asistente con IA para soporte (etapa A: solo esqueleto).
 * Aquí irá la conexión con el proveedor de IA. AÚN NO hay proveedor conectado:
 * si SUPPORT_AI_ENABLED no es "true" devuelve null y el chat usa la guía local (kb.ts).
 */
export type Turno = { role: "usuario" | "ayuda"; body: string };

export async function preguntarIA(historial: Turno[], contexto: string): Promise<string | null> {
  if (process.env.SUPPORT_AI_ENABLED !== "true") return null;
  void historial;
  void contexto;
  throw new Error("No implementado");
}
