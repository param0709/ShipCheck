import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const core = fileURLToPath(new URL("../../packages/core/src/index.ts", import.meta.url));
const voltcart = fileURLToPath(new URL("../../packages/voltcart/src/index.ts", import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@shipcheck/core": core, "@shipcheck/voltcart": voltcart } },
  build: { outDir: "dist", sourcemap: false },
  worker: { format: "es" },
});
