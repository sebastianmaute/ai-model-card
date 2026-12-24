import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, expect, test, vi } from "vitest";
import {
  removeCertificateAction,
  removeSignerAction,
  saveCertificateAction,
  switchProviderOffAction,
  testProviderAction,
  trustProviderAction,
  trustStoredSignerAction,
} from "@/app/(app)/settings/actions";
import { GET } from "@/app/(app)/settings/request/route";
import type { Role } from "@/domain/lifecycle";
import { certificateOverview } from "@/lib/evidence-key";
import { anchorHead } from "@/services/anchors";
import { saveCertificate } from "@/services/certificate-settings";
import { NO_SETTINGS, storedSettings } from "@/services/settings";
import { createCa, daysFromNow } from "../certificate-authority";
import { startServer } from "../local-server";
import { createTimestampService } from "../timestamp-service";
import { makeAccount, sessionFor } from "./auth-helpers";
import { db, makeAdmin, makeDraft, makeUser } from "./helpers";

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
const setting = vi.hoisted(() => ({ keyFile: "" }));
vi.mock("@/lib/env", async (original) => {
  const actual = await original<typeof import("@/lib/env")>();
  return { ...actual, env: () => ({ ...actual.env(), EVIDENCE_KEY_FILE: setting.keyFile }) };
});

const NAME = "Model Card Registry";
const NO_SERVER = { TIMESTAMP_URL: "", TIMESTAMP_CERTIFICATES: [], EVIDENCE_CERTIFICATE_FILE: "" };
const key = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
const folder = mkdtempSync(join(tmpdir(), "actions-"));
const keyFile = join(folder, "key.pem");
writeFileSync(keyFile, key.export({ type: "pkcs8", format: "pem" }));
afterAll(() => rmSync(folder, { recursive: true }));

beforeEach(() => {
  setting.keyFile = keyFile;
  request.headers = new Headers();
});

async function signIn(role: Role): Promise<void> {
  await makeAccount(role);
  request.headers = await sessionFor(`${role}@example.test`);
}

async function startProvider(): Promise<string> {
  const answer = await createTimestampService();
  return (await startServer(async ({ body }) => ({ body: await answer(body) }))).url;
}

const everyAction = (url: string, certificate: string) => {
  const fingerprint = "0".repeat(64);
  return [
    () => testProviderAction(url),
    () => trustProviderAction({ url, fingerprint }),
    () => trustStoredSignerAction(fingerprint),
    () => switchProviderOffAction(),
    () => removeSignerAction(fingerprint),
    () => saveCertificateAction(certificate),
    () => removeCertificateAction(),
  ];
};

const download = (query = `name=${encodeURIComponent(NAME)}`) => GET(new Request(`http://localhost:3000/settings/request?${query}`));

test("an admin can use every action", async () => {
  await signIn("admin");
  const url = await startProvider();
  await makeDraft(await makeUser("model_owner"));
  await anchorHead(db, { timestampUrl: url, blockchain: null });

  const tested = await testProviderAction(url);
  if (!tested.ok) throw new Error(tested.message);
  const { fingerprint } = tested.data;
  expect(await trustProviderAction({ url, fingerprint })).toMatchObject({ ok: true });
  expect(await storedSettings(db)).toMatchObject({ timestampUrl: url, trustedSigners: [tested.data] });
  expect(await removeSignerAction(fingerprint)).toMatchObject({ ok: false, message: expect.stringContaining("Switch the provider off") });
  expect(await switchProviderOffAction()).toMatchObject({ ok: true });
  expect(await removeSignerAction(fingerprint)).toMatchObject({ ok: true });
  expect(await trustStoredSignerAction(fingerprint)).toMatchObject({ ok: true });
  expect(await storedSettings(db)).toMatchObject({ timestampUrl: null, trustedSigners: [tested.data] });

  const certificate = await (await createCa()).certify(NAME, key);
  expect(await saveCertificateAction(certificate)).toMatchObject({ ok: true });
  expect((await storedSettings(db)).certificates).toHaveLength(1);
  expect(await removeCertificateAction()).toMatchObject({ ok: true });
  expect((await storedSettings(db)).certificates).toEqual([]);
});

test.each(["viewer", "model_owner", "approver"] as const)("other roles are refused: %s", async (role) => {
  await signIn(role);
  for (const action of everyAction(await startProvider(), await (await createCa()).certify(NAME, key))) {
    expect(await action()).toMatchObject({ ok: false, message: "You are not allowed to do this." });
  }
  await expect(download()).rejects.toMatchObject({ digest: expect.stringContaining("404") });
  expect(await storedSettings(db)).toEqual(NO_SETTINGS);
});

test("without a session, actions explain it and the route goes to the login page", async () => {
  for (const action of everyAction("http://x.test", "x")) {
    expect(await action()).toMatchObject({ ok: false, message: expect.stringContaining("Your session has ended") });
  }
  await expect(download()).rejects.toMatchObject({ digest: expect.stringContaining("/login") });
});

test("wrong input is refused with a reason", async () => {
  await signIn("admin");
  const file = (message: string) => ({ ok: false, fields: { file: message } });
  expect(await saveCertificateAction("x".repeat(100_001))).toMatchObject(file("This file is too large."));
  expect(await saveCertificateAction(null as never)).toMatchObject({ ok: false, fields: { file: expect.any(String) } });
  expect(await trustProviderAction(null as never)).toMatchObject({ ok: false });
  expect(await testProviderAction(5 as never)).toMatchObject({ ok: false, fields: { url: expect.any(String) } });
  setting.keyFile = "";
  expect(await saveCertificateAction("x")).toMatchObject(file("This server has no signing key yet."));
});

test("the request is downloaded as a file", async () => {
  await signIn("admin");
  const response = await download();
  expect(response.status).toBe(200);
  expect(response.headers.get("content-disposition")).toContain('filename="model-card-registry.csr"');
  expect(await response.text()).toMatch(/^-----BEGIN CERTIFICATE REQUEST-----/);
  expect((await download("name=")).status).toBe(400);
  setting.keyFile = join(folder, "nothing.pem");
  expect((await download()).status).toBe(409);
  setting.keyFile = "";
  await expect(download()).rejects.toMatchObject({ digest: expect.stringContaining("404") });
});

test("the overview describes the certificate, and warns before the first one of the chain ends", async () => {
  expect(await certificateOverview(db)).toEqual({ hasKey: true, details: null, warning: null });
  const issuing = await (await createCa()).createAuthority("Short CA", { validTo: daysFromNow(10) });
  const admin = await makeAdmin();
  await saveCertificate(db, admin, `${await issuing.certify(NAME, key)}${issuing.pem}`, key, NO_SERVER);
  expect(await certificateOverview(db)).toMatchObject({
    hasKey: true,
    details: { name: NAME, issuer: "Short CA" },
    warning: expect.stringContaining("expires on"),
  });
  setting.keyFile = join(folder, "nothing.pem");
  expect(await certificateOverview(db)).toMatchObject({ hasKey: false, warning: expect.stringContaining("EVIDENCE_KEY_FILE") });
  setting.keyFile = "";
  expect(await certificateOverview(db)).toEqual({ hasKey: false, details: null, warning: null });
});
