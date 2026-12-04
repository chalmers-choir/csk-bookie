import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "~": fileURLToPath(new URL("./apps/api/src", import.meta.url)) },
  },
  test: {
    include: ["apps/api/test/oracles/**/*.oracle.test.ts"],
  },
});
