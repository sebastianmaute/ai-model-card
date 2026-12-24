import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { expect, test } from "vitest";
import { readTimestamp, requestTimestamp } from "@/anchors/rfc3161";
import { checkEvidence, type CheckOptions } from "@/evidence/check";
import { fingerprintOf } from "@/evidence/signing";
import { anchorHead } from "@/services/anchors";
import { createEvidence } from "@/services/evidence";
import { createCa, daysFromNow } from "../certificate-authority";
import { startServer } from "../local-server";
import { createTimestampService } from "../timestamp-service";
import { db, makeApproved, makeUser } from "./helpers";

const NAME = "Model Card Registry";
const newKey = (): KeyObject => generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
const key = newKey();

type Signature = { sig: string; certificate?: string; intermediates?: string[]; timestamps?: { type: string; data: string }[] };
type Envelope = { signatures: [Signature] };
type Timestamper = (signature: Buffer) => Promise<Buffer>;

/** With `anchorUrl`, this service also confirms the history up to the approval. */
async function makeEvidence(
  certificates: readonly string[],
  timestamp: Timestamper | null = null,
  anchorUrl: string | null = null,
): Promise<Envelope> {
  const { versionId } = await makeApproved();
  await anchorHead(db, { timestampUrl: anchorUrl, blockchain: null });
  const signer = { key, certificates, timestamp };
  return JSON.parse((await createEvidence(db, await makeUser("viewer"), versionId, signer)).content);
}

const withSignature = (envelope: Envelope, change: Partial<Signature>): Envelope => ({
  ...envelope,
  signatures: [{ ...envelope.signatures[0], ...change }],
});
const encoded = (pem: string) => Buffer.from(pem).toString("base64");

async function check(file: unknown, options: CheckOptions) {
  const findings = await checkEvidence(file, options);
  const textOf = (result: string) => findings.filter((f) => f.result === result).map((f) => f.text).join("\n");
  return { failed: textOf("failed"), passed: textOf("passed"), notes: textOf("note") };
}

async function startTimestamps(time = new Date()) {
  const answer = await createTimestampService({ validFrom: new Date(time.getTime() - 86_400_000), validTo: daysFromNow(3_000) });
  const server = await startServer(async ({ body }) => ({ body: await answer(body, time) }));
  return { server, timestamp: (signature: Buffer) => requestTimestamp(server.url, signature) };
}

const signerOfTimestamp = async ({ signatures: [{ sig, timestamps }] }: Envelope) =>
  (await readTimestamp(Buffer.from(timestamps![0].data, "base64"), Buffer.from(sig, "base64"))).fingerprint;

test("a certificate from the company CA identifies the signer", async () => {
  const ca = await createCa();
  const envelope = await makeEvidence([await ca.certify(NAME, key)]);
  const result = await check(envelope, { ca: [ca.pem], signer: NAME });
  expect(result.failed).toBe("");
  expect(result.passed).toContain(`It was signed by "${NAME}", according to a certificate from "Test Company CA"`);
  expect(result.notes).not.toContain("not checked who signed");
  expect(result.notes).toContain("revoked");
  // The fingerprint still works, alone and together with the certificate.
  expect((await check(envelope, { fingerprint: fingerprintOf(key) })).failed).toBe("");
  expect((await check(envelope, { ca: [ca.pem], signer: NAME, fingerprint: "0".repeat(64) })).failed).toContain("another key");
});

test("certificates in between are included", async () => {
  const root = await createCa();
  const middle = await root.createAuthority("Test Issuing CA");
  const certificate = await middle.certify(NAME, key);
  const envelope = await makeEvidence([certificate, middle.pem]);
  // The same encoding as in-toto's Witness: Base64 of the PEM text.
  expect(envelope.signatures[0]).toMatchObject({ certificate: encoded(certificate), intermediates: [encoded(middle.pem)] });
  const options = { ca: [root.pem], signer: NAME };
  expect((await check(envelope, options)).failed).toBe("");
  expect((await check(withSignature(envelope, { intermediates: [] }), options)).failed).toContain("does not come from");
});

test("without a CA and a name, the certificate is shown but not trusted", async () => {
  const ca = await createCa();
  const envelope = await makeEvidence([await ca.certify(NAME, key)]);
  for (const options of [{}, { ca: [ca.pem] }, { signer: NAME }]) {
    const { failed, passed, notes } = await check(envelope, options);
    expect(failed).toBe("");
    expect(passed).not.toContain("signed by");
    expect(notes).toContain("not checked who signed");
    expect(notes).toContain(NAME);
  }
});

test("wrong CA, wrong name and missing certificate fail", async () => {
  const [ca, other] = [await createCa(), await createCa()];
  const envelope = await makeEvidence([await ca.certify(NAME, key)]);
  expect((await check(envelope, { ca: [other.pem], signer: NAME })).failed).toContain("does not come from");
  expect((await check(envelope, { ca: [ca.pem], signer: "Payroll" })).failed).toContain(`"${NAME}"`);
  const plain = await makeEvidence([]);
  expect((await check(plain, { ca: [ca.pem], signer: NAME })).failed).toContain("no certificate");
  expect(plain.signatures[0]).not.toHaveProperty("certificate");
});

test("a certificate for another key fails, also if nobody asks for it", async () => {
  const ca = await createCa();
  const envelope = await makeEvidence([await ca.certify(NAME, key)]);
  const swapped = withSignature(envelope, { certificate: encoded(await ca.certify(NAME, newKey())) });
  for (const options of [{}, { ca: [ca.pem], signer: NAME }])
    expect((await check(swapped, options)).failed).toContain("belongs to another key");
  expect((await check(withSignature(envelope, { certificate: encoded("x") }), {})).failed).toContain("damaged");
});

test("a genuine certificate among the others does not help a forged one", async () => {
  const [ca, evil] = [await createCa(), await createCa("Evil CA")];
  const forged = await evil.certify(NAME, key);
  const genuine = await ca.certify(NAME, newKey());
  const envelope = await makeEvidence([forged]);
  for (const intermediates of [[genuine], [forged, genuine], [genuine, forged], [forged, genuine, evil.pem]]) {
    const attack = withSignature(envelope, { intermediates: intermediates.map(encoded) });
    expect((await check(attack, { ca: [ca.pem], signer: NAME })).failed).toContain("does not come from");
  }
});

test("only a CA may issue certificates, and only as deep as it is allowed", async () => {
  const root = await createCa();
  const options = { ca: [root.pem], signer: NAME };
  const service = await root.createAuthority("Some web server", { isCa: false });
  expect((await check(await makeEvidence([await service.certify(NAME, key), service.pem]), options)).failed).not.toBe("");
  const limited = await root.createAuthority("Limited CA", { pathLength: 0 });
  const direct = await makeEvidence([await limited.certify(NAME, key), limited.pem]);
  expect((await check(direct, options)).failed).toBe("");
  const deeper = await limited.createAuthority("Deeper CA");
  const envelope = await makeEvidence([await deeper.certify(NAME, key), deeper.pem, limited.pem]);
  expect((await check(envelope, options)).failed).not.toBe("");
  const wrongUse = await makeEvidence([await root.certify(NAME, key, { usage: 0x20 })]);
  expect((await check(wrongUse, options)).failed).toContain("may not sign");
});

test("after the certificate has expired, only a timestamp from an expected signer helps", async () => {
  const ca = await createCa();
  const certificate = await ca.certify(NAME, key, { validTo: daysFromNow(10) });
  const options = { ca: [ca.pem], signer: NAME, now: daysFromNow(20) };
  expect((await check(await makeEvidence([certificate]), options)).failed).toContain("not valid");

  const { server, timestamp } = await startTimestamps();
  const envelope = await makeEvidence([certificate], timestamp, server.url);
  expect(server.requests).toHaveLength(2);
  const signer = await signerOfTimestamp(envelope);
  expect((await check(envelope, { ...options, timestampSigners: [signer] })).failed).toBe("");
  // It only covers the signature then, and says nothing about the approval.
  const onlySignature = await makeEvidence([certificate], timestamp);
  expect((await check(onlySignature, { ...options, timestampSigners: [signer] })).failed).toContain("no timestamp from an expected");
  // Whoever has a stolen old key could also make a timestamp with an old date.
  const { failed } = await check(envelope, options);
  expect(failed).toContain(signer);
  expect(failed).toContain("--timestamp-cert");
  // A timestamp from before or after the lifetime of the certificate does not help either.
  const late = await startTimestamps(daysFromNow(15));
  const lateEnvelope = await makeEvidence([certificate], late.timestamp);
  const lateSigner = await signerOfTimestamp(lateEnvelope);
  expect((await check(lateEnvelope, { ...options, timestampSigners: [lateSigner] })).failed).toContain("not valid");
});

test("a timestamp of the signature from someone else is not accepted", async () => {
  const { timestamp } = await startTimestamps();
  const envelope = await makeEvidence([], timestamp);
  const { failed } = await check(envelope, { fingerprint: fingerprintOf(key), timestampSigners: ["0".repeat(64)] });
  expect(failed).toContain("unexpected certificate");
  // Without an expected certificate, the reader learns that anyone could have made it.
  expect((await check(envelope, { fingerprint: fingerprintOf(key) })).notes).toContain("Anyone could give their certificate that name");
});

test("a timestamp for another signature fails", async () => {
  const { timestamp } = await startTimestamps();
  const [first, second] = [await makeEvidence([], timestamp), await makeEvidence([], timestamp)];
  expect((await check(first, {})).failed).toBe("");
  const swapped = withSignature(first, { timestamps: second.signatures[0].timestamps });
  expect((await check(swapped, {})).failed).toContain("timestamp of the signature is wrong");
});

test("a package is also made while the timestamp service is down", async () => {
  const broken = await startServer(() => ({ status: 500 }));
  const ca = await createCa();
  const certificates = [await ca.certify(NAME, key)];
  const envelope = await makeEvidence(certificates, (signature) => requestTimestamp(broken.url, signature));
  expect(envelope.signatures[0]).not.toHaveProperty("timestamps");
  const { failed, notes } = await check(envelope, { ca: [ca.pem], signer: NAME });
  expect(failed).toBe("");
  expect(notes).toContain("no timestamp");
});

test("the app does not sign with an expired certificate", async () => {
  const ca = await createCa();
  const expired = await ca.certify(NAME, key, { validFrom: daysFromNow(-10), validTo: daysFromNow(-1) });
  await expect(makeEvidence([expired])).rejects.toThrow("certificate of this registry is not valid");
});
