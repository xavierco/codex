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
