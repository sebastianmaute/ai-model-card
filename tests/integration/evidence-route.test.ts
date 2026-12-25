import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, expect, test, vi } from "vitest";
import { POST } from "@/app/(app)/versions/[id]/evidence/route";
import { saveCertificate } from "@/services/certificate-settings";
import { createCa } from "../certificate-authority";
import { makeAccount, sessionFor } from "./auth-helpers";
import { db, makeAdmin, makeApproved } from "./helpers";

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));
const setting = vi.hoisted(() => ({ keyFile: "" }));
vi.mock("@/lib/env", async (original) => {
  const actual = await original<typeof import("@/lib/env")>();
  return { ...actual, env: () => ({ ...actual.env(), EVIDENCE_KEY_FILE: setting.keyFile }) };
});

const NO_SERVER = { TIMESTAMP_URL: "", TIMESTAMP_CERTIFICATES: [], EVIDENCE_CERTIFICATE_FILE: "" };
const newKey = () => generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
const key = newKey();
const folder = mkdtempSync(join(tmpdir(), "route-"));
const keyFile = join(folder, "key.pem");
writeFileSync(keyFile, key.export({ type: "pkcs8", format: "pem" }));
afterAll(() => rmSync(folder, { recursive: true }));

beforeEach(async () => {
  setting.keyFile = keyFile;
  await makeAccount("viewer");
  request.headers = await sessionFor("viewer@example.test");
});

async function download(): Promise<Response> {
  const { versionId: id } = await makeApproved();
  const origin = "http://localhost:3000";
  return POST(new Request(`${origin}/`, { method: "POST", headers: { origin } }), { params: Promise.resolve({ id }) });
}

test("a certificate that no longer fits the key stops the package", async () => {
  expect((await download()).status).toBe(200);
  const other = newKey();
  await saveCertificate(db, await makeAdmin(), await (await createCa()).certify("Model Card Registry", other), other, NO_SERVER);
  const response = await download();
  expect(response.status).toBe(409);
  expect(await response.text()).toBe(
    "The stored certificate belongs to another signing key. An administrator can replace it on the Settings page.",
  );
});

test("a missing key file stops the package with a reason", async () => {
  setting.keyFile = join(folder, "nothing.pem");
  const response = await download();
  expect(response.status).toBe(409);
  expect(await response.text()).toBe("The file named in EVIDENCE_KEY_FILE cannot be read.");
});

test("without a key, there is nothing to download", async () => {
  setting.keyFile = "";
  await expect(download()).rejects.toMatchObject({ digest: expect.stringContaining("404") });
});
