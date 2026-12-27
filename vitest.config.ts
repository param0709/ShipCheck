import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@shipcheck/core": `${here}packages/core/src/index.ts`,
      "@shipcheck/agent": `${here}apps/agent/src/index.ts`,
      "@shipcheck/voltcart": `${here}packages/voltcart/src/index.ts`,
      "@shipcheck/intelligence": `${here}packages/intelligence/src/index.ts`,
    },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
  },
});
