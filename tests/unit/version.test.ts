import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { VERSION } from "@/lib/version";

/** From semver.org, without build data after a "+". */
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[a-zA-Z-][\da-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][\da-zA-Z-]*))*)?$/;

test("the version follows Semantic Versioning", () => expect(VERSION).toMatch(SEMVER));

test("the newest version in the changelog is that of the app", () => {
  const [newest] = [...readFileSync("CHANGELOG.md", "utf8").matchAll(/^## \[(\d[^\]]*)\] - (.+)$/gm)];
  expect(newest?.[1]).toBe(VERSION);
  expect(newest[2]).toMatch(/^(\d{4}-\d{2}-\d{2}|not released yet)$/);
});
