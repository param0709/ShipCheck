import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const core = fileURLToPath(new URL("../../packages/core/src/index.ts", import.meta.url));
const voltcart = fileURLToPath(new URL("../../packages/voltcart/src/index.ts", import.meta.url));
const intelligence = fileURLToPath(new URL("../../packages/intelligence/src/index.ts", import.meta.url));

export default defineConfig({
  plugins: [react()],
  // The workspace packages are built from source, so a clean checkout needs no
  // compiled dist before the site can be built.
  resolve: {
    alias: { "@shipcheck/core": core, "@shipcheck/voltcart": voltcart, "@shipcheck/intelligence": intelligence },
  },
  build: { outDir: "dist", sourcemap: false },
  worker: { format: "es" },
});
