import { execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as pkijs from "pkijs";
import { describe, expect, onTestFinished, test } from "vitest";
import { ValidationFailed } from "@/domain/errors";
import { CertificateError, checkCertificates, describeCertificate } from "@/evidence/certificate";
import { createRequest } from "@/evidence/certificate-request";
import { publicKeyPem } from "@/evidence/signing";
import { expiryWarning } from "@/services/certificate-settings";
import { createCa, daysFromNow } from "../certificate-authority";

const NAME = "Model Card Registry";
const newKey = (): KeyObject => generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
const key = newKey();
const now = new Date();

const derOf = (pem: string): Buffer => Buffer.from(pem.replaceAll(/-----[A-Z ]+-----|\s/g, ""), "base64");
const hasOpenssl = spawnSync("openssl", ["version"]).status === 0;

describe("certificate request", () => {
  test.skipIf(!hasOpenssl)("openssl accepts the request", async () => {
    const folder = mkdtempSync(join(tmpdir(), "request-"));
    onTestFinished(() => rmSync(folder, { recursive: true }));
    const file = join(folder, "request.csr");
    writeFileSync(file, await createRequest(key, { name: NAME, organisation: "Example" }));
    const output = execFileSync("openssl", ["req", "-verify", "-noout", "-subject", "-in", file], { encoding: "utf8" });
    expect(output).toContain(NAME);
    expect(output).toContain("Example");
  });

  test("the request is signed with the key, and does not contain it", async () => {
    const pem = await createRequest(key, { name: NAME });
    expect(pem).toMatch(/^-----BEGIN CERTIFICATE REQUEST-----\n/);
    expect(pem).not.toContain("PRIVATE");
    const request = pkijs.CertificationRequest.fromBER(new Uint8Array(derOf(pem)));
    expect(await request.verify()).toBe(true);
    expect(Buffer.from(request.subjectPublicKeyInfo.toSchema().toBER())).toEqual(derOf(publicKeyPem(key)));
    expect(request.subject.typesAndValues).toHaveLength(1);
  });

  test("names with special characters stay complete", async () => {
    const names = { name: 'Müller, "R&D" / KI+', organisation: "株式会社 <x>=y" };
    const request = pkijs.CertificationRequest.fromBER(new Uint8Array(derOf(await createRequest(key, names))));
    const values = request.subject.typesAndValues.map(({ type, value }) => [type, value.valueBlock.value]);
    expect(values).toEqual([["2.5.4.10", names.organisation], ["2.5.4.3", names.name]]);
  });

  test.each([
    ["name", { name: " " }],
    ["name", { name: "x".repeat(65) }],
    ["name", { name: "a\nb" }],
    ["name", { name: "a\u202eb" }],
    ["organisation", { name: NAME, organisation: "x".repeat(65) }],
    ["organisation", { name: NAME, organisation: "a\u0000b" }],
  ])("a wrong %s is refused: %j", async (field, subject) => {
    const error = await createRequest(key, subject).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ValidationFailed);
    expect(Object.keys((error as ValidationFailed).fields)).toEqual([field]);
  });
});

describe("certificate file", () => {
  test("a normal file from Windows works", async () => {
    const root = await createCa();
    const issuing = await root.createAuthority("Test Issuing CA");
    const own = await issuing.certify(NAME, key);
    const text = `\ufeffBag Attributes\n${own}\nissuer=x\n${issuing.pem}${root.pem}end`.replaceAll("\n", "\r\n");
    const certificates = checkCertificates(text, key, now);
    expect(certificates).toHaveLength(3);
    expect(describeCertificate(certificates[0])).toEqual({ name: NAME, issuer: "Test Issuing CA", expires: expect.any(Date) });
  });

  const DAMAGED = "This file contains a damaged certificate.";
  const TOGETHER = "The certificates do not belong together. Add those between yours and the CA, in this order.";
  test.each<[string, string, () => Promise<string>]>([
    ["private key", "This file contains a private key. Treat that key as exposed. Nothing was saved.", async () =>
      `${await (await createCa()).certify(NAME, key)}${newKey().export({ type: "pkcs8", format: "pem" })}`],
    ["old private key", "This file contains a private key. Treat that key as exposed. Nothing was saved.", async () =>
      newKey().export({ type: "sec1", format: "pem" }).toString()],
    ["no certificate", "This file contains no certificate in PEM format.", async () => "hello"],
    ["damaged", DAMAGED, async () => (await (await createCa()).certify(NAME, key)).replace(/[A-Za-z]{20}/, "x")],
    ["cut off", DAMAGED, async () => (await (await createCa()).certify(NAME, key)).slice(0, 200)],
    ["other key", "The first certificate must be the one for this app's signing key.", async () =>
      (await createCa()).certify(NAME, newKey())],
    ["CA first", "The first certificate must be the one for this app's signing key.", async () => {
      const ca = await createCa();
      return `${ca.pem}${await ca.certify(NAME, key)}`;
    }],
    ["expired", "The certificate is not valid now.", async () =>
      (await createCa()).certify(NAME, key, { validFrom: daysFromNow(-9), validTo: daysFromNow(-1) })],
    ["not valid yet", "The certificate is not valid now.", async () =>
      (await createCa()).certify(NAME, key, { validFrom: daysFromNow(1) })],
    ["expired in between", "The certificate is not valid now.", async () => {
      const issuing = await (await createCa()).createAuthority("Old CA", { validFrom: daysFromNow(-9), validTo: daysFromNow(-1) });
      return `${await issuing.certify(NAME, key)}${issuing.pem}`;
    }],
    ["may not sign", "The certificate may not be used to sign documents.", async () =>
      (await createCa()).certify(NAME, key, { usage: 0x20 })],
    ["foreign CA", TOGETHER, async () => {
      // The same name, but another key.
      const [ca, other] = [await createCa(), await createCa()];
      return `${await ca.certify(NAME, key)}${other.pem}`;
    }],
    ["wrong order", TOGETHER, async () => {
      const root = await createCa();
      const issuing = await root.createAuthority("Test Issuing CA");
      return `${await issuing.certify(NAME, key)}${root.pem}${issuing.pem}`;
    }],
    ["too many", "This file is too large.", async () => {
      const ca = await createCa();
      return `${await ca.certify(NAME, key)}${ca.pem.repeat(10)}`;
    }],
    ["too large", "This file is too large.", async () => `${await (await createCa()).certify(NAME, key)}${"x".repeat(100_000)}`],
  ])("refused: %s", async (_name, message, makeFile) => {
    const text = await makeFile();
    expect(() => checkCertificates(text, key, now)).toThrow(new CertificateError(message));
  });
});

test("the warning starts 30 days before the end", () => {
  const today = new Date("2027-02-01T12:00:00Z");
  expect(expiryWarning(new Date("2027-03-04T12:00:00Z"), today)).toBeNull();
  expect(expiryWarning(new Date("2027-03-03T12:00:00Z"), today)).toContain("expires on 3 Mar 2027");
  expect(expiryWarning(new Date("2027-02-01T11:59:59Z"), today)).toContain("has expired");
});
