import { execFile } from "node:child_process";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { build } from "esbuild";
import { eq } from "drizzle-orm";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { POST } from "@/app/(app)/versions/[id]/evidence/route";
import { historyEntries } from "@/db/schema";
import { NotFound } from "@/domain/errors";
import { checkEvidence, type Finding } from "@/evidence/check";
import { fingerprintOf, signStatement } from "@/evidence/signing";
import { anchorHead } from "@/services/anchors";
import { createEvidence } from "@/services/evidence";
import { getVersion, saveCard } from "@/services/registry";
import { retire } from "@/services/workflow";
import { startServer } from "../local-server";
import { startCalendar } from "../test-calendar";
import { createTimestampService } from "../timestamp-service";
import { makeAccount, sessionFor } from "./auth-helpers";
import { FULL_CARD, db, makeApproved, makeDraft, makeUser, ownerPool } from "./helpers";

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));
const setting = vi.hoisted(() => ({ key: null as unknown }));
vi.mock("@/lib/evidence-key", () => ({ evidenceKey: () => setting.key }));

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
  return JSON.parse((await createEvidence(db, await makeUser("viewer", "Vera Viewer"), versionId, key)).content);
}

/** Someone changes the content and signs it again with their own key. */
function resign(envelope: Envelope, change: (statement: Statement) => void, signer = newKey()): Envelope {
  const statement = payloadOf(envelope);
  statement.predicate.publicKey = createPublicKey(signer).export({ type: "spki", format: "pem" });
  change(statement);
  return JSON.parse(signStatement(statement, signer));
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
  expect(await run(envelope, "--key", "0".repeat(64))).toMatchObject({ code: 1 });
  expect(await run(resign(envelope, ({ predicate }) => (predicate.version.status = "approved")))).toMatchObject({
    code: 1,
  });
  expect(await run("no json")).toMatchObject({ code: 1, stdout: expect.stringContaining("not an evidence package") });
}, 30_000);
