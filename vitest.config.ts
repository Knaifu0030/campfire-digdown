import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "client", "src"),
      "@shared": path.resolve(__dirname, "shared"),
    },
  },
  test: {
    environment: "node",
    include: [
      "client/src/game/sim/__tests__/**/*.test.ts",
      "client/src/game/__tests__/**/*.test.ts",
      "client/src/game/meta/__tests__/**/*.test.ts",
      "client/src/game/audio/__tests__/**/*.test.ts",
      "client/src/game/net/__tests__/**/*.test.ts",
      "server/__tests__/**/*.test.ts",
    ],
  },
});
