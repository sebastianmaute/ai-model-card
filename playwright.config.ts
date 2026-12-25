import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { E2E_DATABASE, requireSetting, withDatabase } from "./tests/integration/databases";

if (existsSync(".env")) process.loadEnvFile(".env");

// `localhost`, not 127.0.0.1: cookies and the login's origin check depend on the name.
const PORT = 3100;
const baseURL = `http://localhost:${PORT}`;

// Git ignores this folder. The key is only for tests.
const keyFile = resolve("tests/e2e/.auth/evidence-key.pem");
mkdirSync("tests/e2e/.auth", { recursive: true });
try {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  writeFileSync(keyFile, privateKey.export({ type: "pkcs8", format: "pem" }), { flag: "wx", mode: 0o600 });
} catch (error) {
  // An earlier run or another worker has already created it.
  if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
}

// Runs the vulnerability check, which changes the versions of all tests.
const JOURNEY = "vulnerability-journey.spec.ts";
// Changes the settings that all tests share.
const SETTINGS = "settings.spec.ts";

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: true,
  workers: 4,
  reporter: [["list"], ["html", { open: "never" }]],
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    { name: "setup", testMatch: /.*\.setup\.ts/ },
    { name: "chromium", use: { ...devices["Desktop Chrome"] }, dependencies: ["setup"], testIgnore: [JOURNEY, SETTINGS] },
    { name: "journey", use: { ...devices["Desktop Chrome"] }, dependencies: ["chromium"], testMatch: JOURNEY },
    { name: "settings", use: { ...devices["Desktop Chrome"] }, dependencies: ["journey"], testMatch: SETTINGS },
  ],
  webServer: {
    // The production build, because the security policy differs in development.
    command: `pnpm exec next start --port ${PORT}`,
    url: `${baseURL}/login`,
    env: {
      DATABASE_URL: withDatabase(requireSetting("DATABASE_URL"), E2E_DATABASE),
      BETTER_AUTH_SECRET: "only-for-tests-only-for-tests-only-for-tests",
      BETTER_AUTH_URL: baseURL,
      TRUSTED_PROXIES: "",
      EVIDENCE_KEY_FILE: keyFile,
      // Values from the server would win over what the tests choose in the app.
      TIMESTAMP_URL: "",
      TIMESTAMP_CERTIFICATES: "",
      EVIDENCE_CERTIFICATE_FILE: "",
      // Only changes what the pages say. The web app itself never contacts a source.
      VULNERABILITY_SOURCE: "osv",
    },
  },
});
