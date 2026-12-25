import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "next/font/local": fileURLToPath(new URL("./tests/fuente-falsa.ts", import.meta.url)), "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { include: ["tests/**/*.test.ts"], globalSetup: ["./tests/base-vacia.ts"], setupFiles: ["./tests/base-lista.ts"] },
});
