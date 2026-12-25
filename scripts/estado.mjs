// Estado de ESTA instalación en JSON, solo lectura. Se corre dentro del contenedor: docker exec <contenedor> node scripts/estado.mjs
// Le pregunta a la app en marcha por su socket local (sin puertos ni rutas web).
import http from "node:http";

const fallar = (error) => {
  console.log(JSON.stringify({ error }));
  process.exit(1);
};
const pedido = http.request({ socketPath: "/tmp/citadent-soporte.sock", method: "POST", timeout: 15_000 }, (res) => {
  let cuerpo = "";
  res.setEncoding("utf8");
  res.on("data", (trozo) => (cuerpo += trozo));
  res.on("end", () => {
    console.log(cuerpo);
    if (!cuerpo.includes('"version"')) process.exitCode = 1;
  });
});
pedido.on("timeout", () => (pedido.destroy(), fallar("la app no contestó a tiempo")));
pedido.on("error", (e) => fallar(`la app no está en marcha (${e.code ?? "sin código"})`));
pedido.end(JSON.stringify({ accion: "estado" }));
