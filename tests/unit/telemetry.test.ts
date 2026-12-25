import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// Next.js reads these files before it decides whether to send anything.
test.each([".env.development", ".env.production"])("%s switches off the usage reports of Next.js, and contains nothing else", (file) => {
  const settings = readFileSync(file, "utf8").split(/\r?\n/).filter((row) => row !== "" && !row.startsWith("#"));
  expect(settings).toEqual(["NEXT_TELEMETRY_DISABLED=1"]);
});
