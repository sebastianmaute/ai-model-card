import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, expect, test, vi } from "vitest";
import { certificateOverview, evidenceSigner, evidenceStatus } from "@/lib/evidence-key";
import { checkEvidence } from "@/evidence/check";
import { anchorHead, anchorSettings } from "@/services/anchors";
import { saveCertificate } from "@/services/certificate-settings";
import { createEvidence } from "@/services/evidence";
import { changeSettings, effectiveSettings, type ServerSettings } from "@/services/settings";
import { removeSigner, switchProviderOff, testProvider, trustProvider } from "@/services/timestamp-settings";
import { runScript } from "../run-script";
import { createCa, daysFromNow } from "../certificate-authority";
import { startServer } from "../local-server";
import { createTimestampService } from "../timestamp-service";
import { db, makeAdmin, makeApproved, makeDraft, makeUser } from "./helpers";

const setting = vi.hoisted(() => ({ values: {} as Record<string, unknown> }));
vi.mock("@/lib/env", async (original) => {
  const actual = await original<typeof import("@/lib/env")>();
  return { ...actual, env: () => ({ ...actual.env(), ...setting.values }) };
});

const NO_SERVER: ServerSettings = { TIMESTAMP_URL: "", TIMESTAMP_CERTIFICATES: [], EVIDENCE_CERTIFICATE_FILE: "" };
const NAME = "Model Card Registry";
const newKey = () => generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
const key = newKey();
const folder = mkdtempSync(join(tmpdir(), "settings-"));
const keyFile = join(folder, "key.pem");
writeFileSync(keyFile, key.export({ type: "pkcs8", format: "pem" }));
afterAll(() => rmSync(folder, { recursive: true }));

beforeEach(() => {
  setting.values = { ...NO_SERVER, EVIDENCE_KEY_FILE: keyFile };
});

async function startProvider(): Promise<string> {
  const answer = await createTimestampService();
  return (await startServer(async ({ body }) => ({ body: await answer(body) }))).url;
}

async function trustNewProvider() {
  const admin = await makeAdmin();
  const url = await startProvider();
  const { fingerprint } = await testProvider(admin, url);
  await trustProvider(db, admin, { url, fingerprint }, NO_SERVER);
  return { admin, url, fingerprint };
}

const FROM_APP = { url: "http://app.test", signer: "a".repeat(64), certificate: "APP" };
const FROM_SERVER = { url: "http://server.test", signer: "b".repeat(64), file: "C:/certificate.pem" };
const combinations = [false, true].flatMap((url) =>
  [false, true].flatMap((signers) => [false, true].map((file) => ({ url, signers, file }))),
);

test.each(combinations)("each value on the server wins on its own: %o", async ({ url, signers, file }) => {
  await changeSettings(db, await makeAdmin(), () => ({
    timestampUrl: FROM_APP.url,
    trustedSigners: [{ fingerprint: FROM_APP.signer, signer: "x", issuer: "y", expires: "2030-01-01T00:00:00.000Z" }],
    certificates: [FROM_APP.certificate],
  }));
  const server = {
    TIMESTAMP_URL: url ? FROM_SERVER.url : "",
    TIMESTAMP_CERTIFICATES: signers ? [FROM_SERVER.signer] : [],
    EVIDENCE_CERTIFICATE_FILE: file ? FROM_SERVER.file : "",
  };
  expect(await effectiveSettings(db, server)).toEqual({
    timestampUrl: { value: url ? FROM_SERVER.url : FROM_APP.url, isFromServer: url },
    signers: { value: [signers ? FROM_SERVER.signer : FROM_APP.signer], isFromServer: signers },
    certificates: { value: file ? [] : [FROM_APP.certificate], isFromServer: file },
  });
});

test("without any setting, no provider is asked and any signer is accepted", async () => {
  expect(await effectiveSettings(db, NO_SERVER)).toEqual({
    timestampUrl: { value: null, isFromServer: false },
    signers: { value: null, isFromServer: false },
    certificates: { value: [], isFromServer: false },
  });
  const inForce = await effectiveSettings(db, NO_SERVER);
  expect(anchorSettings(inForce, { BLOCKCHAIN_ANCHORING: "off" })).toEqual({ timestampUrl: null, timestampSigners: null, blockchain: null });
});

test("the commands use the settings from the app, and say whom they trust", async () => {
  // The commands are programs of their own, so they always have the real time.
  vi.useRealTimers();
  await makeDraft(await makeUser("model_owner"));
  const nobody = await runScript("scripts/verify-history.ts", {});
  expect(nobody).toMatchObject({ code: 0, output: expect.stringContaining("No trusted certificates are chosen") });

  const { admin, fingerprint } = await trustNewProvider();
  const added = await runScript("scripts/anchor-history.ts", {});
  expect(added).toMatchObject({ code: 0, output: expect.stringContaining("proof added") });
  for (const { output } of [added, await runScript("scripts/verify-history.ts", {})]) {
    expect(output).toContain(`Trusted timestamp certificates (set in the app): ${fingerprint}`);
  }
  const other = "b".repeat(64);
  const strict = await runScript("scripts/verify-history.ts", { TIMESTAMP_CERTIFICATES: other });
  expect(strict).toMatchObject({ code: 1, output: expect.stringContaining(`(set on the server): ${other}`) });

  await switchProviderOff(db, admin, NO_SERVER);
  await removeSigner(db, admin, fingerprint, NO_SERVER);
  const removed = await runScript("scripts/verify-history.ts", {});
  expect(removed).toMatchObject({ code: 1, output: expect.stringContaining("unexpected certificate") });
  expect(removed.output).toContain("Trusted timestamp certificates (set in the app): none");
  // Without a provider, the daily command still has to notice what is wrong.
  const daily = await runScript("scripts/anchor-history.ts", {});
  expect(daily).toMatchObject({ code: 1, output: expect.stringContaining("unexpected certificate") });
  expect(daily.output).toContain("No outside proofs are switched on");
}, 60_000);

test("a package is signed with the certificate and timestamp from the app", async () => {
  const { admin, url, fingerprint } = await trustNewProvider();
  const root = await createCa();
  const issuing = await root.createAuthority("Test Issuing CA");
  await saveCertificate(db, admin, `${await issuing.certify(NAME, key)}${issuing.pem}`, key, NO_SERVER);
  const { versionId } = await makeApproved();
  await anchorHead(db, { timestampUrl: url, timestampSigners: [fingerprint], blockchain: null });
  expect(await evidenceStatus(db)).toEqual({ state: "ready" });
  const { content } = await createEvidence(db, admin, versionId, (await evidenceSigner(db))!);
  const envelope = JSON.parse(content);
  expect(envelope.signatures[0].timestamps).toHaveLength(1);
  const findings = await checkEvidence(envelope, { ca: [root.pem], signer: NAME, timestampSigners: [fingerprint] });
  expect(findings.filter(({ result }) => result === "failed")).toEqual([]);
});

test("a certificate file on the server wins over the one from the app", async () => {
  const ca = await createCa();
  await saveCertificate(db, await makeAdmin(), await ca.certify("From the app", key), key, NO_SERVER);
  const file = join(folder, "certificate.pem");
  const certificate = (await ca.certify("From the server", key)).trim();
  writeFileSync(file, certificate);
  setting.values = { ...setting.values, EVIDENCE_CERTIFICATE_FILE: file };
  expect((await evidenceSigner(db))?.certificates).toEqual([certificate]);
});

test("without a key there are no packages", async () => {
  setting.values = { ...setting.values, EVIDENCE_KEY_FILE: "" };
  expect(await evidenceStatus(db)).toEqual({ state: "off" });
  expect(await evidenceSigner(db)).toBeNull();
});

test("a missing file does not break pages, and its path is not shown", async () => {
  const missing = join(folder, "nothing.pem");
  for (const name of ["EVIDENCE_KEY_FILE", "EVIDENCE_CERTIFICATE_FILE"]) {
    setting.values = { ...NO_SERVER, EVIDENCE_KEY_FILE: keyFile, [name]: missing };
    const status = await evidenceStatus(db);
    expect(status).toEqual({ state: "unusable", message: `The file named in ${name} cannot be read.` });
  }
});

test("a certificate that does not fit or has expired makes packages unusable", async () => {
  const admin = await makeAdmin();
  const ca = await createCa();
  const other = newKey();
  await saveCertificate(db, admin, await ca.certify(NAME, other), other, NO_SERVER);
  expect(await evidenceStatus(db)).toMatchObject({ state: "unusable", message: expect.stringContaining("belongs to another signing key") });

  const expired = await ca.certify(NAME, key, { validFrom: daysFromNow(-9), validTo: daysFromNow(-1) });
  await changeSettings(db, admin, (current) => ({ ...current, certificates: [expired] }));
  expect(await evidenceStatus(db)).toMatchObject({ state: "unusable", message: expect.stringContaining("not valid at the moment") });

  const valid = await ca.certify(NAME, key);
  for (const certificates of [["nonsense"], [valid, "nonsense"]]) {
    await changeSettings(db, admin, (current) => ({ ...current, certificates }));
    expect(await evidenceStatus(db)).toMatchObject({ state: "unusable", message: expect.stringContaining("damaged") });
    expect(await certificateOverview(db)).toMatchObject({ details: null, warning: expect.stringContaining("damaged") });
  }
});
