import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["convex/**/*.test.ts", "src/**/*.test.ts", "scripts/**/*.test.mjs"],
    environment: "node",
    testTimeout: 15_000,
    hookTimeout: 15_000,
  },
});
