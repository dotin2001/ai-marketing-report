import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "."),
    },
  },
  test: {
    environment: "jsdom",
    exclude: ["**/node_modules/**", "tests/browser/**"],
    setupFiles: ["./tests/setup.ts"],
  },
});
