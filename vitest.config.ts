import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    passWithNoTests: true,
    globalSetup: ["tests/global-setup.ts"],
    testTimeout: 20000,
  },
});
