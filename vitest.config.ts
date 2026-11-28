import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // node:sqlite prints an ExperimentalWarning; keep test output clean.
    execArgv: ["--disable-warning=ExperimentalWarning"],
  },
});
