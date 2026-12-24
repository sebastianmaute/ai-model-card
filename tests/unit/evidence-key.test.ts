import { execFile } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, onTestFinished, test } from "vitest";
import { fingerprintOf, readSigningKey } from "@/evidence/signing";

function newFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "key-"));
  onTestFinished(() => rmSync(folder, { recursive: true }));
  return folder;
}

const createKey = (file: string) =>
  promisify(execFile)(process.execPath, ["--import", "tsx", "scripts/create-signing-key.ts"], {
    env: {
      ...process.env,
      DATABASE_URL: "postgresql://x/x",
      BETTER_AUTH_SECRET: "s".repeat(32),
      BETTER_AUTH_URL: "http://localhost:3000",
      EVIDENCE_KEY_FILE: file,
    },
  });

test("the command creates a key once, and never shows it", async () => {
  const file = join(newFolder(), "key.pem");
  const { stdout } = await createKey(file);
  const saved = readFileSync(file, "utf8");
  expect(stdout).toContain(fingerprintOf(readSigningKey(file)));
  expect(stdout).not.toContain("PRIVATE");
  await expect(createKey(file)).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining("already exists") });
  expect(readFileSync(file, "utf8")).toBe(saved);
  await expect(createKey("")).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining("EVIDENCE_KEY_FILE") });
}, 30_000);

test("other kinds of keys are refused without showing them", () => {
  const file = join(newFolder(), "key.pem");
  const pem = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  for (const content of [pem, "secret text"]) {
    writeFileSync(file, content);
    expect(() => readSigningKey(file)).toThrow("ECDSA P-256");
  }
  expect(() => readSigningKey(join(newFolder(), "none.pem"))).toThrow("EVIDENCE_KEY_FILE");
});
