import { execFile } from "node:child_process";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { build } from "esbuild";
import { desc, eq } from "drizzle-orm";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { POST } from "@/app/(app)/versions/[id]/evidence/route";
import { readTimestamp, requestTimestamp } from "@/anchors/rfc3161";
import { historyAnchors, historyEntries } from "@/db/schema";
import { NotFound } from "@/domain/errors";
import { checkEvidence, type Finding } from "@/evidence/check";
import { fingerprintOf, signStatement } from "@/evidence/signing";
import { anchorHead } from "@/services/anchors";
import { createEvidence } from "@/services/evidence";
import { getVersion, saveCard } from "@/services/registry";
import { approve, retire } from "@/services/workflow";
import { createCa } from "../certificate-authority";
import { startServer } from "../local-server";
import { startCalendar } from "../test-calendar";
import { createTimestampService } from "../timestamp-service";
import { makeAccount, sessionFor } from "./auth-helpers";
import { findingsMark } from "@/domain/vulnerabilities/findings-mark";
import { listFindings } from "@/services/finding-queries";
import { findingsOf, makeListed, python, startOsv } from "./finding-helpers";
import { FULL_CARD, db, makeApproved, makeDraft, makeUser, ownerPool, submitDraft } from "./helpers";

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));
const setting = vi.hoisted(() => ({ key: null as unknown }));
vi.mock("@/lib/evidence-key", () => ({
  evidenceSigner: () => setting.key && { key: setting.key, certificates: [], timestamp: null },
}));

const newKey = () => generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
const key = newKey();
const fingerprint = fingerprintOf(key);

beforeEach(() => {
  setting.key = key;
});

type Envelope = { payloadType: string; payload: string; signatures: { keyid: string; sig: string }[] };
// The statement is taken apart in many ways here, so its exact type would only be in the way.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Statement = any;

const payloadOf = (envelope: Envelope): Statement => JSON.parse(Buffer.from(envelope.payload, "base64").toString("utf8"));
const failed = (findings: readonly Finding[]) => findings.filter(({ result }) => result === "failed").map(({ text }) => text);
const textOf = (findings: readonly Finding[]) => findings.map(({ text }) => text).join("\n");

async function makeEvidence(versionId: string): Promise<Envelope> {
  return JSON.parse((await createEvidence(db, await makeUser("viewer", "Vera Viewer"), versionId, {
    key,
    certificates: [],
    timestamp: null,
  })).content);
}

/** Someone changes the content and signs it again with their own key. */
function resign(envelope: Envelope, change: (statement: Statement) => void, signer = newKey()): Envelope {
  const statement = payloadOf(envelope);
  statement.predicate.publicKey = createPublicKey(signer).export({ type: "spki", format: "pem" });
  change(statement);
  return signStatement(statement, signer) as Envelope;
}

test("real package passes", async () => {
  const { versionId } = await makeApproved();
  const answer = await createTimestampService();
  const timestamps = await startServer(async ({ body }) => ({ body: await answer(body) }));
  const calendar = await startCalendar();
  const settings = {
    timestampUrl: timestamps.url,
    blockchain: { calendars: [calendar.url], isTrusted: () => true },
  };
  await anchorHead(db, settings);
  calendar.confirm();
  await anchorHead(db, settings);

  const findings = await checkEvidence(await makeEvidence(versionId), { fingerprint });
  expect(failed(findings)).toEqual([]);
  const text = textOf(findings);
  for (const part of ["Test Timestamp Service", "Bitcoin block 900000", "Test approver", "internal only", "approved"])
    expect(text).toContain(part);
  expect(text).toMatch(/had the status "approved"/);
  // The download itself is newer than any proof.
  expect(text).toContain("Entry 5 has no outside proof yet");
});

test("the file follows the DSSE and in-toto formats", async () => {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  const sha256 = "ab".repeat(32);
  const { details } = await getVersion(db, versionId);
  await saveCard(db, owner, versionId, {
    card: FULL_CARD,
    risk: "low",
    expectedRevision: 2,
    details: { ...details, sha256 },
  });
  const envelope = await makeEvidence(versionId);
  expect(envelope.payloadType).toBe("application/vnd.in-toto+json");
  expect(envelope.signatures).toEqual([{ keyid: fingerprint, sig: expect.any(String) }]);
  const statement = payloadOf(envelope);
  expect(statement._type).toBe("https://in-toto.io/Statement/v1");
  expect(statement.subject).toEqual([
    { name: expect.stringContaining("(model file)"), digest: { sha256 } },
    { name: expect.stringContaining("(card)"), digest: { sha256: expect.stringMatching(/^[0-9a-f]{64}$/) } },
  ]);
  // Checked here without the app's own code, as another tool would do it.
  const payload = Buffer.from(envelope.payload, "base64");
  const signed = Buffer.concat([Buffer.from(`DSSEv1 28 application/vnd.in-toto+json ${payload.length} `), payload]);
  const signature = Buffer.from(envelope.signatures[0].sig, "base64");
  expect(verify("sha256", signed, statement.predicate.publicKey, signature)).toBe(true);
});

test("a changed package fails", async () => {
  const { versionId } = await makeApproved();
  const envelope = await makeEvidence(versionId);
  const statement = payloadOf(envelope);
  statement.predicate.version.conditions = "none";
  const changed = { ...envelope, payload: Buffer.from(JSON.stringify(statement)).toString("base64") };
  expect(failed(await checkEvidence(changed, {})).join()).toContain("changed after it was signed");
  const wrongSignature = { ...envelope, signatures: [{ ...envelope.signatures[0], sig: "AAAA" }] };
  expect(failed(await checkEvidence(wrongSignature, {}))).not.toEqual([]);
});

const CHANGES: [string, (statement: Statement) => void][] = [
  ["condition", ({ predicate }) => (predicate.version.conditions = "none")],
  ["status", ({ predicate }) => (predicate.version.status = "retired")],
  ["card text", ({ predicate }) => (predicate.version.snapshot.risks = "none")],
  ["model name", ({ predicate }) => (predicate.version.snapshot.model.name = "Other")],
  ["approver", ({ predicate }) => (predicate.version.approverId = predicate.version.submitterId)],
  ["history text", ({ predicate }) => (predicate.entries[0].content.reason = "x")],
  ["left-out entry", ({ predicate }) => predicate.entries.splice(2, 1)],
  ["chain link", ({ predicate }) => (predicate.chain[1] = "0".repeat(64))],
  ["subject", ({ subject }) => (subject[0].digest.sha256 = "0".repeat(64))],
  ["approver's name", ({ predicate }) => (predicate.version.approverName = "Dr. Somebody Else")],
  ["foreign entry", ({ predicate }) => (predicate.entries[0].content.versionId = null)],
];

test("any change is found, even if it is signed again", async () => {
  const { versionId } = await makeApproved();
  const answer = await createTimestampService();
  const server = await startServer(async ({ body }) => ({ body: await answer(body) }));
  await anchorHead(db, { timestampUrl: server.url, blockchain: null });
  const envelope = await makeEvidence(versionId);
  for (const [name, change] of CHANGES)
    expect(failed(await checkEvidence(resign(envelope, change), {})), name).not.toEqual([]);
});

test("re-signed package needs the right key", async () => {
  const { versionId } = await makeApproved();
  const copy = resign(await makeEvidence(versionId), () => undefined);
  expect(failed(await checkEvidence(copy, { fingerprint })).join()).toContain("another key");
  const unchecked = await checkEvidence(copy, {});
  expect(failed(unchecked)).toEqual([]);
  expect(textOf(unchecked)).toContain("not checked who signed");
});

test("nothing about others is included", async () => {
  const other = await makeUser("model_owner", "Olga Other");
  const otherVersion = await makeDraft(other);
  const { versionId } = await makeApproved();
  await ownerPool.query("UPDATE models SET name = 'Secret project' WHERE owner_id = $1", [other.id]);
  const text = JSON.stringify(payloadOf(await makeEvidence(versionId)));
  for (const secret of ["Olga Other", "Secret project", other.id, otherVersion]) expect(text).not.toContain(secret);
});

test("download is in the history, also in the package itself", async () => {
  const { versionId } = await makeApproved();
  const statement = payloadOf(await makeEvidence(versionId));
  const [entry] = await db.select().from(historyEntries).where(eq(historyEntries.action, "export_evidence"));
  expect(entry).toMatchObject({ versionId, actorId: expect.any(String) });
  expect(statement.predicate.entries.at(-1).content).toMatchObject({ id: entry.id, action: "export_evidence" });
  expect(statement.predicate.people).toContainEqual({ id: entry.actorId, name: "Vera Viewer" });
});

test("no package while the history has problems", async () => {
  const { versionId } = await makeApproved();
  await ownerPool.query("UPDATE model_versions SET conditions = 'none'");
  await expect(makeEvidence(versionId)).rejects.toThrow("does not match its history");
  await expect(makeEvidence("abc")).rejects.toThrow(NotFound);
});

test.each([null, "text", {}, { payload: 1 }, { payloadType: "x", payload: "", signatures: [] }])(
  "%j is not an evidence package",
  async (file) => expect(failed(await checkEvidence(file, {}))).toEqual(["This is not an evidence package."]),
);

const post = (id: string, origin: string | null = "http://localhost:3000") =>
  POST(new Request("http://localhost:3000/", { method: "POST", headers: origin ? { origin } : {} }), {
    params: Promise.resolve({ id }),
  });

test("the page sends the file only with a key, a session and from its own form", async () => {
  const { versionId, owner } = await makeApproved();
  await makeAccount("viewer", "v@example.test");
  await expect(post(versionId)).rejects.toMatchObject({ digest: expect.stringContaining("/login") });

  request.headers = await sessionFor("v@example.test");
  const response = await post(versionId);
  expect(response.headers.get("content-disposition")).toContain(".evidence.json");
  expect(failed(await checkEvidence(await response.json(), { fingerprint }))).toEqual([]);

  expect((await post(versionId, "https://evil.example")).status).toBe(403);
  await ownerPool.query("UPDATE model_versions SET conditions = 'none'");
  expect((await post(versionId)).status).toBe(409);
  setting.key = null;
  await expect(post(versionId)).rejects.toMatchObject({ digest: expect.stringContaining("404") });
  expect(owner).toBeTruthy();
});

// The tool runs in its own process, where the tests cannot move the clock.
const ALWAYS = { validFrom: new Date("2020-01-01"), validTo: new Date("2045-01-01") };

test("tool runs alone", async () => {
  const { versionId, owner } = await makeApproved();
  await retire(db, owner, versionId, { reason: "Replaced" });
  const envelope = await makeEvidence(versionId);
  const folder = mkdtempSync(join(tmpdir(), "evidence-"));
  onTestFinished(() => rmSync(folder, { recursive: true }));
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
  expect(scripts["build:tool"]).toContain("tools/build.mjs");
  const { toolOptions } = await import("../../tools/build.mjs");
  await build({ ...toolOptions, outfile: join(folder, "verify-evidence.mjs") });

  const run = async (file: unknown, ...args: string[]) => {
    writeFileSync(join(folder, "file.json"), typeof file === "string" ? file : JSON.stringify(file));
    const command = ["verify-evidence.mjs", "file.json", ...args];
    try {
      return { code: 0, ...(await promisify(execFile)(process.execPath, command, { cwd: folder, env: { NODE_ENV: "test" } })) };
    } catch (error) {
      return error as { code: number; stdout: string; stderr: string };
    }
  };
  expect(await run(envelope, "--key", fingerprint)).toMatchObject({ code: 0, stdout: expect.stringContaining("retired") });
  // Without a fingerprint anyone could have signed, so this must not look like a success.
  expect(await run(envelope)).toMatchObject({ code: 2, stdout: expect.stringContaining("not checked who signed") });
  expect((await run(envelope)).stdout).not.toContain("All checks passed");
  expect(await run(envelope, "--key", fingerprint, "--timestamp-cert", "0".repeat(64))).toMatchObject({ code: 1 });
  // A company certificate can replace the fingerprint, but only together with the expected name.
  const ca = await createCa(undefined, ALWAYS);
  writeFileSync(join(folder, "ca.pem"), ca.pem);
  const [signature] = envelope.signatures;
  const certificate = Buffer.from(await ca.certify("Model Card Registry", key, ALWAYS)).toString("base64");
  const certified = { ...envelope, signatures: [{ ...signature, certificate }] };
  expect(await run(certified, "--ca", "ca.pem", "--signer", "Model Card Registry")).toMatchObject({ code: 0 });
  expect(await run(certified, "--ca", "ca.pem", "--signer", "Payroll")).toMatchObject({ code: 1 });
  expect(await run(certified, "--ca", "ca.pem")).toMatchObject({ code: 1, stderr: expect.stringContaining("Usage") });
  expect(await run(certified, "--ca", "none.pem", "--signer", "x")).toMatchObject({ code: 1, stderr: expect.stringContaining("CA file") });
  expect(await run(certified, "--ca", "file.json", "--signer", "x")).toMatchObject({ code: 1, stderr: expect.stringContaining("CA file") });
  expect(await run(envelope, "--key", "0".repeat(64))).toMatchObject({ code: 1 });
  expect(await run(resign(envelope, ({ predicate }) => (predicate.version.status = "approved")))).toMatchObject({
    code: 1,
  });
  expect(await run("no json")).toMatchObject({ code: 1, stdout: expect.stringContaining("not an evidence package") });
}, 30_000);

const timestampsAt = async (time: () => Date, options = {}) => {
  const answer = await createTimestampService(options);
  return startServer(async ({ body }) => ({ body: await answer(body, time()) }));
};

/** Stores a proof for the newest entry past the services. */
async function insertAnchor(method: "rfc3161" | "opentimestamps", prove: (hash: string) => Promise<Buffer>): Promise<void> {
  const [{ seq, hash }] = await db.select().from(historyEntries).orderBy(desc(historyEntries.seq)).limit(1);
  const proof = (await prove(hash)).toString("base64");
  await db.insert(historyAnchors).values({ seq, hash, proof, method, provider: "127.0.0.1", createdAt: new Date() });
}

test("a stored blockchain proof that cannot be read does not stop evidence packages", async () => {
  const { versionId } = await makeApproved();
  await insertAnchor("opentimestamps", async () => Buffer.from("damaged"));
  expect(failed(await checkEvidence(await makeEvidence(versionId), {}))).toEqual([]);
});

test("a timestamp that is older than the approval fails", async () => {
  const { versionId } = await makeApproved();
  const past = new Date(Date.now() - 300 * 86_400_000);
  const server = await timestampsAt(() => past, { validFrom: new Date(past.getTime() - 86_400_000) });
  await insertAnchor("rfc3161", async (hash) => requestTimestamp(server.url, hash));
  await expect(makeEvidence(versionId)).rejects.toThrow("dated later than the timestamp");
});

test("the tool can insist on a certificate for timestamps", async () => {
  const { versionId } = await makeApproved();
  const server = await timestampsAt(() => new Date());
  await anchorHead(db, { timestampUrl: server.url, blockchain: null });
  const envelope = await makeEvidence(versionId);
  const [{ proof, hash }] = await db.select().from(historyAnchors);
  const { fingerprint: signer } = await readTimestamp(Buffer.from(proof, "base64"), hash);
  const known = await checkEvidence(envelope, { fingerprint, timestampSigners: [signer.toUpperCase()] });
  expect(failed(known)).toEqual([]);
  expect(textOf(known)).toContain("expected certificate");
  expect(textOf(known)).not.toContain("Anyone could");
  const unknown = await checkEvidence(envelope, { fingerprint, timestampSigners: ["0".repeat(64)] });
  expect(failed(unknown).join()).toContain("unexpected certificate");

  // Whoever controls the database can delete proofs, so asking for them must not pass without any.
  const without = resign(envelope, ({ predicate }) => (predicate.proofs = []), key);
  expect(failed(await checkEvidence(without, { fingerprint, timestampSigners: [signer] })).join()).toContain(
    "no timestamp from an expected certificate",
  );
  expect(failed(await checkEvidence(without, { fingerprint }))).toEqual([]);

  const empty = resign(envelope, ({ predicate }) => Object.assign(predicate, { proofs: [], entries: [], chain: [] }), key);
  const reasons = failed(await checkEvidence(empty, { fingerprint }));
  expect(reasons).not.toEqual([]);
  const strict = failed(await checkEvidence(empty, { fingerprint, timestampSigners: [signer] }));
  expect(strict).toEqual([...reasons, "The package contains no history that a timestamp could cover."]);
});

test("a finished blockchain proof is used, even if an earlier one never finishes", async () => {
  const { versionId } = await makeApproved();
  const [stuck, working] = [await startCalendar(), await startCalendar()];
  const using = (url: string) => ({ timestampUrl: null, blockchain: { calendars: [url], isTrusted: () => true } });
  await anchorHead(db, using(stuck.url));
  const pending = await makeEvidence(versionId);
  // A promise is not a proof, so nothing is covered yet.
  expect(textOf(await checkEvidence(pending, {}))).toContain("Entries 1, 2, 3, 4, 5 have no outside proof yet");

  await anchorHead(db, using(working.url));
  working.confirm();
  await anchorHead(db, using(working.url));
  const text = textOf(await checkEvidence(await makeEvidence(versionId), {}));
  expect(text).toContain("Entries 1 to 5 existed before Bitcoin block 900000");
  expect(text).toContain("Entry 6 has no outside proof yet");
});

test("text from the file cannot imitate results or control the terminal", async () => {
  const { versionId } = await makeApproved();
  const evil = "x\u001b[2J\u001b[8m\nOK     It was signed with the expected key.\r\n\u202e\u009b\u2028\nAll checks passed.";
  const forged = resign(await makeEvidence(versionId), ({ predicate }) => {
    predicate.version.approverName = evil;
    predicate.version.conditions = evil;
    predicate.version.snapshot.model.name = evil;
    for (const person of predicate.people) person.name = evil;
    predicate.issuedAt = "2027-01-01T00:00:00Z";
  });
  const text = (await checkEvidence(forged, {})).map((finding) => finding.text);
  for (const line of text) expect(line).not.toMatch(/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u);
  expect(text.join("\n")).toContain('"x');
});

test("an expired approval is not called approved", async () => {
  const { versionId } = await makeApproved();
  const envelope = await makeEvidence(versionId);
  const later = new Date(Date.now() + 40 * 86_400_000);
  const now = textOf(await checkEvidence(envelope, {}));
  expect(now).toContain('had the status "approved"');
  expect(now).not.toContain("has expired since");
  expect(textOf(await checkEvidence(envelope, { now: later }))).toContain("The approval has expired since");

  vi.useFakeTimers({ now: later, toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const text = textOf(await checkEvidence(await makeEvidence(versionId), {}));
  expect(text).toContain('had the status "expired"');
  expect(text).not.toContain('status "approved"');
});

/** An approved version with two components and one open finding. */
async function approvedWithComponents(): Promise<string> {
  const { owner, versionId } = await makeListed(python("torch"), python("numpy"));
  await (await startOsv({ torch: ["CVE-1"] })).check();
  await submitDraft(owner, versionId);
  await approveNow(versionId);
  return versionId;
}

async function approveNow(versionId: string): Promise<void> {
  const { revision } = await getVersion(db, versionId);
  await approve(db, await makeUser("approver"), versionId, {
    expiresOn: "2999-12-31",
    conditions: null,
    today: "2027-01-01",
    expectedRevision: revision,
    seenFindings: findingsMark(await listFindings(db, versionId)),
  });
}

test("a package with components passes and names the open findings", async () => {
  const versionId = await approvedWithComponents();
  expect(await findingsOf(versionId)).toHaveLength(1);
  const envelope = await makeEvidence(versionId);
  expect(payloadOf(envelope).predicate.components).toContainEqual(python("torch"));
  const findings = await checkEvidence(envelope, { fingerprint });
  expect(failed(findings)).toEqual([]);
  expect(textOf(findings)).toContain("The list of 2 components is the approved one.");
  expect(textOf(findings)).toContain("When it was approved, 1 serious finding had no valid answer.");
});

test("a package tells how far the version was checked at its approval", async () => {
  const text = async (versionId: string) => textOf(await checkEvidence(await makeEvidence(versionId), {}));
  expect(await text(await approvedWithComponents())).toMatch(/The last check before that was at \S+ and covered all 2 components\./);
  const { owner, versionId } = await makeListed(python("torch"));
  await submitDraft(owner, versionId);
  await approveNow(versionId);
  const unchecked = await text(versionId);
  expect(unchecked).toContain("When it was approved, it had not been checked for known vulnerabilities.");
  expect(unchecked).not.toContain("0 serious");

  const partial = await makeListed(python("torch"), python("numpy", "latest"));
  await (await startOsv()).check();
  await submitDraft(partial.owner, partial.versionId);
  await approveNow(partial.versionId);
  expect(await text(partial.versionId)).toContain("but 1 of 2 components could not be checked");
});

test("any change to the components is found, even if it is signed again", async () => {
  const envelope = await makeEvidence(await approvedWithComponents());
  const changes: [string, (statement: Statement) => void][] = [
    ["changed", ({ predicate }) => (predicate.components[0].version = "9.9")],
    ["internal mark", ({ predicate }) => (predicate.components[0].isInternal = true)],
    ["added", ({ predicate }) => predicate.components.push(python("scipy"))],
    ["removed", ({ predicate }) => predicate.components.pop()],
    ["empty", ({ predicate }) => (predicate.components = [])],
    ["left out", ({ predicate }) => delete predicate.components],
  ];
  for (const [name, change] of changes) {
    const text = failed(await checkEvidence(resign(envelope, change), {})).join();
    expect(text, name).toContain("component");
  }
  const without = await makeEvidence((await makeApproved()).versionId);
  const invented = resign(without, ({ predicate }) => (predicate.components = [python("torch")]));
  expect(failed(await checkEvidence(invented, {})).join()).toContain("component");
});

test("no package if the stored components were changed", async () => {
  const versionId = await approvedWithComponents();
  await ownerPool.query("UPDATE version_components SET version = '9.9' WHERE name = 'torch'");
  await expect(makeEvidence(versionId)).rejects.toThrow("component");
});

test("a package from before component lists still passes", async () => {
  const sample = JSON.parse(readFileSync("tests/samples/evidence-before-components.json", "utf8"));
  const findings = await checkEvidence(sample, {});
  expect(failed(findings)).toEqual([]);
  expect(textOf(findings)).toContain("lists no components");
});
