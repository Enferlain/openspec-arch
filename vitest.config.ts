import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    passWithNoTests: true,
    globalSetup: ["tests/global-setup.ts"],
    testTimeout: 20000,
    // Tests never reach an installed code-evidence provider unless they name one (the live test removes this).
    env: { OPENSPEC_ARCH_CODEBASE_MEMORY: "/nonexistent/codebase-memory-mcp" },
  },
});
