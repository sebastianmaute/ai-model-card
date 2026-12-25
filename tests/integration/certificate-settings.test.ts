import { generateKeyPairSync } from "node:crypto";
import { expect, test, vi } from "vitest";
import { PermissionDenied } from "@/domain/errors";
import { removeCertificate, saveCertificate } from "@/services/certificate-settings";
import { verifyHistory } from "@/services/integrity";
import { NO_SETTINGS, storedSettings, type ServerSettings } from "@/services/settings";
import { createCa } from "../certificate-authority";
import { db, makeAdmin, makeUser } from "./helpers";

const NO_SERVER: ServerSettings = { TIMESTAMP_URL: "", TIMESTAMP_CERTIFICATES: [], EVIDENCE_CERTIFICATE_FILE: "" };
const ON_SERVER = { ...NO_SERVER, EVIDENCE_CERTIFICATE_FILE: "C:/secret/place.pem" };
const newKey = () => generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
const key = newKey();

async function makeFile(): Promise<string> {
  const issuing = await (await createCa()).createAuthority("Test Issuing CA");
  return `${await issuing.certify("Model Card Registry", key)}${issuing.pem}`;
}

test("the chain is stored, and can be removed", async () => {
  const admin = await makeAdmin();
  await saveCertificate(db, admin, `text before\r\n${await makeFile()}`, key, NO_SERVER);
  const { certificates } = await storedSettings(db);
  expect(certificates).toHaveLength(2);
  expect(certificates[0]).toMatch(/^-----BEGIN CERTIFICATE-----/);
  expect((await verifyHistory(db)).problems).toEqual([]);
  await removeCertificate(db, admin, NO_SERVER);
  expect(await storedSettings(db)).toEqual(NO_SETTINGS);
});

test("a refused file stores nothing, and a private key is neither stored nor logged", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const admin = await makeAdmin();
  const pem = newKey().export({ type: "pkcs8", format: "pem" }).toString();
  const refusal = await saveCertificate(db, admin, `${await makeFile()}${pem}`, key, NO_SERVER).catch((error: unknown) => error);
  expect(refusal).toMatchObject({ fields: { file: expect.stringContaining("private key") } });
  expect(JSON.stringify(refusal)).not.toContain(pem.split("\n")[1]);
  expect(await storedSettings(db)).toEqual(NO_SETTINGS);
  expect(log).not.toHaveBeenCalled();
});

test("a certificate on the server cannot be changed here", async () => {
  const admin = await makeAdmin();
  await expect(saveCertificate(db, admin, await makeFile(), key, ON_SERVER)).rejects.toThrow("This is set on the server.");
  await expect(removeCertificate(db, admin, ON_SERVER)).rejects.toThrow("This is set on the server.");
});

test("only admins", async () => {
  const file = await makeFile();
  for (const role of ["viewer", "model_owner", "approver"] as const) {
    const actor = await makeUser(role);
    await expect(saveCertificate(db, actor, file, key, NO_SERVER)).rejects.toThrow(PermissionDenied);
    await expect(removeCertificate(db, actor, NO_SERVER)).rejects.toThrow(PermissionDenied);
  }
});
