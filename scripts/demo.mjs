// Arranca la app con datos ficticios en data/demo, sin tocar los datos reales.
import { spawn } from "node:child_process";

const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-H", process.env.HOST || "127.0.0.1", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, DEMO_MODE: "1", DATA_DIR: "data/demo" },
});
child.on("exit", (code) => process.exit(code ?? 0));
