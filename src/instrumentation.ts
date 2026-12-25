import type { Instrumentation } from "next";

/** Errores del servidor al registro de fallas. Sin esperarlo: no frena la respuesta. */
export const onRequestError: Instrumentation.onRequestError = async (error, pedido, contexto) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { anotarErrorDeServidor } = await import("./lib/fallas-servidor");
  void anotarErrorDeServidor(error, pedido, contexto);
};

// Next llama a register() una vez al arrancar el servidor.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { marcarIpReal } = await import("./lib/support/ip");
    marcarIpReal();
    const { startRateScheduler } = await import("./lib/rates");
    startRateScheduler();
    const { abrirMesa } = await import("./lib/support/mesa");
    abrirMesa();
    const { iniciarAvisos } = await import("./lib/support/avisos");
    iniciarAvisos();
  }
}
