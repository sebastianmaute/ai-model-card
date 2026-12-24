import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { historyAnchors, historyEntries } from "@/db/schema";
import { PermissionDenied, ValidationFailed } from "@/domain/errors";
import type { Actor } from "@/domain/lifecycle";
import { anchorHead, listProofs } from "@/services/anchors";
import { verifyHistory } from "@/services/integrity";
import { NO_SETTINGS, changeSettings, storedSettings, type ServerSettings } from "@/services/settings";
import {
  removeSigner,
  switchProviderOff,
  testProvider,
  trustProvider,
  trustStoredSigner,
  unexpectedSigners,
} from "@/services/timestamp-settings";
import type { Answering } from "../http-server";
import { startServer } from "../local-server";
import { createTimestampService } from "../timestamp-service";
import { db, makeAdmin, makeDraft, makeUser } from "./helpers";

const NO_SERVER: ServerSettings = { TIMESTAMP_URL: "", TIMESTAMP_CERTIFICATES: [], EVIDENCE_CERTIFICATE_FILE: "" };

/** A service that can be given another certificate while it runs. */
async function startProvider(options: Parameters<typeof createTimestampService>[0] = {}) {
  let answer = await createTimestampService(options);
  const { url } = await startServer(async ({ body }) => ({ body: await answer(body) }));
  return {
    url,
    changeCertificate: async () => {
      answer = await createTimestampService();
    },
  };
}

async function trust(admin: Actor, url: string, server = NO_SERVER) {
  const signer = await testProvider(admin, url);
  await trustProvider(db, admin, { url, fingerprint: signer.fingerprint }, server);
  return signer;
}

const settingsEntries = () => db.select().from(historyEntries).where(eq(historyEntries.action, "change_settings"));

test("testing shows the signer and saves nothing", async () => {
  const validTo = new Date("2030-05-12T00:00:00Z");
  const { url } = await startProvider({ validTo });
  expect(await testProvider(await makeAdmin(), url)).toEqual({
    signer: "Test Timestamp Service",
    issuer: "Test CA",
    fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
    expires: validTo.toISOString(),
  });
  expect(await settingsEntries()).toEqual([]);
});

test("trusting saves the address and the certificate", async () => {
  const { url } = await startProvider();
  const signer = await trust(await makeAdmin(), url);
  expect(await storedSettings(db)).toEqual({ ...NO_SETTINGS, timestampUrl: url, trustedSigners: [signer] });
  expect((await verifyHistory(db)).problems).toEqual([]);
});

test("a provider with another certificate than the one shown is refused", async () => {
  const admin = await makeAdmin();
  const { url, changeCertificate } = await startProvider();
  const { fingerprint } = await testProvider(admin, url);
  await changeCertificate();
  await expect(trustProvider(db, admin, { url, fingerprint }, NO_SERVER)).rejects.toMatchObject({
    fields: { url: "The provider now uses another certificate. Test it again." },
  });
  expect(await storedSettings(db)).toEqual(NO_SETTINGS);
});

test("earlier certificates stay trusted when the provider changes", async () => {
  const admin = await makeAdmin();
  const first = await trust(admin, (await startProvider()).url);
  const { url } = await startProvider();
  const second = await trust(admin, url);
  expect(await storedSettings(db)).toMatchObject({ timestampUrl: url, trustedSigners: [first, second] });
});

test("trusting the same certificate twice lists it once", async () => {
  const admin = await makeAdmin();
  const { url } = await startProvider();
  const signer = await trust(admin, url);
  await trust(admin, `${url}/other`);
  expect(await storedSettings(db)).toMatchObject({ timestampUrl: `${url}/other`, trustedSigners: [signer] });
});

const TLS_SERVER = "1.3.6.1.5.5.7.3.1";
const answering = (answer: Answering) => async () => (await startServer(answer)).url;

test.each<[string, () => Promise<string>]>([
  ["another protocol", async () => "ftp://timestamp.example.test"],
  ["no address", async () => "timestamp"],
  ["a user name and password", async () => (await startProvider()).url.replace("//", "//user:secret@")],
  ["a closed port", async () => "http://127.0.0.1:1"],
  ["status 500", answering(() => ({ status: 500 }))],
  ["a redirect", answering(() => ({ status: 302, headers: { location: "http://127.0.0.1:1" } }))],
  ["a web page", answering(() => ({ body: "<html></html>" }))],
  ["too much data", answering(() => ({ body: Buffer.alloc(2_000_000) }))],
  ["a certificate for another purpose", async () => (await startProvider({ usage: TLS_SERVER })).url],
  ["a clock that is wrong", async () => {
    const answer = await createTimestampService({ validFrom: new Date(0) });
    const past = new Date(Date.now() - 3_600_000);
    return (await startServer(async ({ body }) => ({ body: await answer(body, past) }))).url;
  }],
])("a wrong provider is refused: %s", async (_name, start) => {
  const admin = await makeAdmin();
  const url = await start();
  const refused = { constructor: ValidationFailed, fields: { url: expect.stringMatching(/\.$/) } };
  await expect(testProvider(admin, url)).rejects.toMatchObject(refused);
  await expect(trustProvider(db, admin, { url, fingerprint: "0".repeat(64) }, NO_SERVER)).rejects.toMatchObject(refused);
  expect(await settingsEntries()).toEqual([]);
});

test("the address on the server cannot be changed, but its certificate can be trusted", async () => {
  const admin = await makeAdmin();
  const [here, elsewhere] = [await startProvider(), await startProvider()];
  const server = { ...NO_SERVER, TIMESTAMP_URL: here.url };
  await expect(trust(admin, elsewhere.url, server)).rejects.toThrow("This is set on the server.");
  await expect(switchProviderOff(db, admin, server)).rejects.toThrow("This is set on the server.");
  const signer = await trust(admin, here.url, server);
  expect(await storedSettings(db)).toEqual({ ...NO_SETTINGS, trustedSigners: [signer] });
});

test("the certificates on the server cannot be changed, and limit the choice of the provider", async () => {
  const admin = await makeAdmin();
  const [expected, other] = [await startProvider(), await startProvider()];
  const { fingerprint } = await testProvider(admin, expected.url);
  const server = { ...NO_SERVER, TIMESTAMP_CERTIFICATES: [fingerprint] };
  await expect(trust(admin, other.url, server)).rejects.toThrow(ValidationFailed);
  await trust(admin, expected.url, server);
  expect(await storedSettings(db)).toEqual({ ...NO_SETTINGS, timestampUrl: expected.url });
  await expect(removeSigner(db, admin, fingerprint, server)).rejects.toThrow("This is set on the server.");
  await expect(trustStoredSigner(db, admin, fingerprint, server)).rejects.toThrow("This is set on the server.");
});

test("the last trusted certificate cannot be removed while a provider is set", async () => {
  const admin = await makeAdmin();
  const { url } = await startProvider();
  const first = await trust(admin, (await startProvider()).url);
  const { fingerprint } = await trust(admin, url);
  await removeSigner(db, admin, first.fingerprint, NO_SERVER);
  await expect(removeSigner(db, admin, fingerprint, NO_SERVER)).rejects.toThrow("Switch the provider off first");
  await switchProviderOff(db, admin, NO_SERVER);
  await expect(removeSigner(db, admin, fingerprint, { ...NO_SERVER, TIMESTAMP_URL: url })).rejects.toThrow("Switch the provider off first");
  await removeSigner(db, admin, fingerprint, NO_SERVER);
  expect(await storedSettings(db)).toEqual({ ...NO_SETTINGS, trustedSigners: [] });
});

async function storeProof(url: string): Promise<void> {
  await makeDraft(await makeUser("model_owner"));
  await anchorHead(db, { timestampUrl: url, blockchain: null });
}

test("after the last certificate was removed, its proofs count as unexpected", async () => {
  const admin = await makeAdmin();
  const { url } = await startProvider();
  await storeProof(url);
  expect(await listProofs(db, admin, null)).toMatchObject([{ state: "signerUnchecked" }]);
  expect((await verifyHistory(db, { timestampSigners: null })).problems).toEqual([]);
  expect(await listProofs(db, admin, [])).toMatchObject([{ state: "unexpected" }]);
  expect((await verifyHistory(db, { timestampSigners: [] })).problems).toEqual([expect.stringContaining("unexpected certificate")]);
  const [result] = await anchorHead(db, { timestampUrl: `${url.replace("127.0.0.1", "localhost")}`, timestampSigners: [], blockchain: null });
  expect(result).toMatchObject({ outcome: "failed", reason: expect.stringContaining("unexpected certificate") });
});

test("a certificate from a stored proof can be trusted again", async () => {
  const admin = await makeAdmin();
  const { url } = await startProvider();
  await storeProof(url);
  const signer = await testProvider(admin, url);
  await trustStoredSigner(db, admin, signer.fingerprint, NO_SERVER);
  expect(await storedSettings(db)).toEqual({ ...NO_SETTINGS, trustedSigners: [signer] });
  await expect(trustStoredSigner(db, admin, "0".repeat(64), NO_SERVER)).rejects.toThrow("No stored proof was signed with this certificate.");
});

test("the signers that would become unexpected are named", async () => {
  const admin = await makeAdmin();
  const [first, second] = [await startProvider(), await startProvider()];
  await storeProof(first.url);
  await storeProof(first.url);
  await storeProof(second.url.replace("127.0.0.1", "localhost"));
  const [one, two] = [await testProvider(admin, first.url), await testProvider(admin, second.url)];
  expect(await unexpectedSigners(db, admin, [])).toEqual([one, two]);
  expect(await unexpectedSigners(db, admin, [one.fingerprint])).toEqual([two]);
});

test("a damaged proof does not hide the other signers", async () => {
  const admin = await makeAdmin();
  const { url } = await startProvider();
  await storeProof(url);
  const [{ seq, hash }] = await db.select().from(historyAnchors);
  await db.insert(historyAnchors).values({ seq, hash, method: "rfc3161", provider: "x", proof: "AAAA", createdAt: new Date() });
  expect(await unexpectedSigners(db, admin, [])).toEqual([await testProvider(admin, url)]);
});

test("strange names are stored as plain text", async () => {
  const { url } = await startProvider({ name: `Evil\u0000 \u202e${"x".repeat(500)}` });
  const { signer } = await trust(await makeAdmin(), url);
  expect(signer).toMatch(/^Evil x+…$/);
  expect(signer.length).toBeLessThanOrEqual(200);
});

test("only admins", async () => {
  const { url } = await startProvider();
  const fingerprint = "0".repeat(64);
  for (const role of ["viewer", "model_owner", "approver"] as const) {
    const actor = await makeUser(role);
    for (const action of [
      testProvider(actor, url),
      trustProvider(db, actor, { url, fingerprint }, NO_SERVER),
      trustStoredSigner(db, actor, fingerprint, NO_SERVER),
      unexpectedSigners(db, actor, []),
      switchProviderOff(db, actor, NO_SERVER),
      removeSigner(db, actor, fingerprint, NO_SERVER),
    ])
      await expect(action).rejects.toThrow(PermissionDenied);
  }
});

test("removing an unknown certificate changes nothing", async () => {
  const admin = await makeAdmin();
  await changeSettings(db, admin, (current) => ({ ...current, timestampUrl: "http://x.test" }));
  await removeSigner(db, admin, "0".repeat(64), NO_SERVER);
  expect((await storedSettings(db)).trustedSigners).toBeNull();
});
