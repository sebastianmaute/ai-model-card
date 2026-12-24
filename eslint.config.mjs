// Adapted from AI PM Cockpit 1.23.1, eslint.config.mjs.
import { createRequire } from "node:module";
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const reactVersion = createRequire(import.meta.url)("react/package.json").version;

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  // Pinning the React version keeps eslint-plugin-react from detecting it, which
  // crashes under ESLint 10. Never set `flowVersion`: it reopens a similar failure.
  { settings: { react: { version: reactVersion } } },
  globalIgnores([
    ".next/**",
    "dist/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "coverage/**",
    ".claude/**",
    ".superpowers/**",
    "playwright-report/**",
    "test-results/**",
  ]),
]);
