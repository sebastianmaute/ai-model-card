import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

if (existsSync(".env")) process.loadEnvFile(".env");

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    // Matches TEST_DATABASE_COUNT in tests/integration/databases.ts: one database per worker.
    maxWorkers: 8,
    coverage: {
      provider: "v8",
      // Pages and components are covered by the browser tests, which this report does not see.
      include: [
        "src/{anchors,domain,evidence,exports,lib,sbom,services,sources}/**/*.ts",
        "src/app/**/{actions,route}.ts",
        "src/proxy.ts",
      ],
      thresholds: { lines: 80, functions: 80, statements: 80, branches: 80 },
    },
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["tests/unit/**/*.test.{ts,tsx}"],
          setupFiles: ["./vitest.setup.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          globalSetup: ["./tests/integration/global-setup.ts"],
          setupFiles: ["./vitest.setup.ts", "./tests/integration/setup.ts"],
          testTimeout: 20_000,
        },
      },
    ],
  },
});
