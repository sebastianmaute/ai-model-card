import { execFile } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, onTestFinished, test } from "vitest";
import { readCertificates } from "@/evidence/certificate";
import { fingerprintOf, readSigningKey } from "@/evidence/signing";
import { createCa } from "../certificate-authority";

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

test("the certificate file must begin with the certificate for the signing key", async () => {
  const key = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
  const root = await createCa();
  const issuing = await root.createAuthority("Test Issuing CA");
  const certificate = await issuing.certify("Model Card Registry", key);
  const file = join(newFolder(), "certificate.pem");
  writeFileSync(file, `Bag Attributes\r\n${certificate}\n${issuing.pem}`.replaceAll("\n", "\r\n"));
  const certificates = readCertificates(file, key);
  expect(certificates).toHaveLength(2);
  expect(certificates[0].replaceAll("\r", "").trim()).toBe(certificate.trim());

  for (const content of ["secret text", issuing.pem, `${issuing.pem}${certificate}`, certificate.replace(/[A-Za-z]{20}/, "x")]) {
    writeFileSync(file, content);
    expect(() => readCertificates(file, key)).toThrow(/^The file named in EVIDENCE_CERTIFICATE_FILE/);
  }
  // The same rules as for an uploaded file, or auditors would refuse the packages.
  const other = await root.createAuthority("Other CA");
  for (const [content, reason] of [
    [`${certificate}${issuing.pem.slice(0, 200)}`, "damaged"],
    [`${certificate}${other.pem}`, "in this order"],
    [await issuing.certify("Model Card Registry", key, { usage: 0x04 }), "may not be used to sign"],
  ]) {
    writeFileSync(file, content);
    expect(() => readCertificates(file, key)).toThrow(/^The file named in EVIDENCE_CERTIFICATE_FILE/);
    expect(() => readCertificates(file, key)).toThrow(reason);
  }
  expect(() => readCertificates(join(newFolder(), "none.pem"), key)).toThrow("EVIDENCE_CERTIFICATE_FILE cannot be read");
});
