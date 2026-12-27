import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    env: { PROVIDER_BASE_URL: "http://127.0.0.1:9" },
    exclude: [...configDefaults.exclude, "tests/**"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      reportsDirectory: "coverage",
      // loaders.ts talks to the database; index.ts and chat-ui.ts only re-export.
      include: ["src/**/*.ts"],
      exclude: ["src/index.ts", "src/chat-ui.ts", "src/loaders.ts"],
    },
  },
});
