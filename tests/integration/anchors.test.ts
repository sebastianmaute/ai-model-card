import { asc, eq, sql } from "drizzle-orm";
import { expect, onTestFinished, test, vi } from "vitest";
import { historyAnchors, historyEntries } from "@/db/schema";
import { GENESIS_HASH, contentHash, linkHash } from "@/domain/chain";
import { readTimestamp, requestTimestamp } from "@/anchors/rfc3161";
import { PermissionDenied } from "@/domain/errors";
import { anchorHead, listProofs, type AnchorSettings } from "@/services/anchors";
import { contentOf } from "@/services/history";
import { verifyHistory } from "@/services/integrity";
import { startServer } from "../local-server";
import { BLOCK_HEIGHT, startCalendar } from "../test-calendar";
import { createTimestampService } from "../timestamp-service";
import { databaseError, db, failureCode, makeDraft, makeUser, ownerDb, ownerPool } from "./helpers";
import { runScript } from "../run-script";

const OFF: AnchorSettings = { timestampUrl: null, blockchain: null };

async function startTimestampServer() {
  const answer = await createTimestampService();
  return startServer(async ({ body }) => ({ body: await answer(body) }));
}
const throughCalendars = (...calendars: string[]) => ({ calendars, isTrusted: () => true });
const addHistory = async () => makeDraft(await makeUser("model_owner"));
const outcomes = async (settings: AnchorSettings) =>
  (await anchorHead(db, settings)).map(({ method, outcome }) => `${method} ${outcome}`);

test("nothing is sent by default", async () => {
  await addHistory();
  expect(await anchorHead(db, OFF)).toEqual([]);
  expect(await db.select().from(historyAnchors)).toEqual([]);
});

test("an empty history needs no proof", async () => {
  const server = await startTimestampServer();
  expect(await anchorHead(db, { ...OFF, timestampUrl: server.url })).toEqual([]);
  expect(server.requests).toEqual([]);
});

test("timestamp is stored and readable, once per state", async () => {
  await addHistory();
  const server = await startTimestampServer();
  const settings = { ...OFF, timestampUrl: server.url };
  expect(await outcomes(settings)).toEqual(["rfc3161 added"]);
  expect(await outcomes(settings)).toEqual(["rfc3161 current"]);
  expect(server.requests).toHaveLength(1);

  const proofs = await listProofs(db, await makeUser("admin"));
  expect(proofs).toEqual([
    expect.objectContaining({
      seq: 2,
      method: "rfc3161",
      state: "signerUnchecked",
      detail: expect.stringMatching(/^Test Timestamp Service \(Test CA\), certificate [0-9a-f]{64}$/),
    }),
  ]);
  expect(Math.abs(proofs[0].provenAt!.getTime() - Date.now())).toBeLessThan(60_000);

  await addHistory();
  expect(await outcomes(settings)).toEqual(["rfc3161 added"]);
  expect((await verifyHistory(db)).problems).toEqual([]);
});

test("one failing service does not stop the other", async () => {
  await addHistory();
  const broken = await startServer(() => ({ status: 500 }));
  const calendar = await startCalendar();
  const settings = { timestampUrl: broken.url, blockchain: throughCalendars(calendar.url) };
  expect(await outcomes(settings)).toEqual(["rfc3161 failed", "opentimestamps added"]);
  expect(await db.select().from(historyAnchors)).toHaveLength(1);
});

test("blockchain proof is completed later", async () => {
  await addHistory();
  const calendar = await startCalendar();
  const settings = { ...OFF, blockchain: throughCalendars(calendar.url) };
  const viewer = await makeUser("approver");
  await anchorHead(db, settings);
  expect(await listProofs(db, viewer)).toMatchObject([{ state: "pending" }]);
  expect(await outcomes(settings)).toEqual(["opentimestamps current"]);

  calendar.confirm();
  await addHistory();
  expect(await outcomes(settings)).toEqual(["opentimestamps added", "opentimestamps completed"]);
  // Newest first. The pending proof stays stored, but the completed one replaces it here.
  expect(await listProofs(db, viewer)).toMatchObject([
    { seq: 4, state: "pending" },
    { seq: 2, state: "blockUnchecked", detail: expect.stringContaining(`block ${BLOCK_HEIGHT}`) },
  ]);
  expect(await db.select().from(historyAnchors)).toHaveLength(3);
});

/** Changes an entry, and then recalculates the chain like someone who knows how it works. */
async function rewriteHistory(reason: string): Promise<void> {
  await ownerPool.query("ALTER TABLE history_entries DISABLE TRIGGER USER");
  await ownerDb.update(historyEntries).set({ reason }).where(eq(historyEntries.seq, 2));
  let prevHash = GENESIS_HASH;
  for (const entry of await ownerDb.select().from(historyEntries).orderBy(asc(historyEntries.seq))) {
    const hash = linkHash(prevHash, contentHash(contentOf(entry)));
    await ownerDb.update(historyEntries).set({ prevHash, hash }).where(eq(historyEntries.id, entry.id));
    prevHash = hash;
  }
  await ownerPool.query("ALTER TABLE history_entries ENABLE TRIGGER USER");
}

test("rewritten history is found", async () => {
  await addHistory();
  await addHistory();
  await rewriteHistory("first change");
  // Without a proof from outside, nobody can tell.
  expect((await verifyHistory(db)).problems).toEqual([]);

  await anchorHead(db, { ...OFF, timestampUrl: (await startTimestampServer()).url });
  expect((await verifyHistory(db)).problems).toEqual([]);
  await rewriteHistory("second change");
  expect((await verifyHistory(db)).problems).toEqual(["Entry 4 is not the one that was confirmed by 127.0.0.1."]);
});

test("removed newest entries and damaged proofs are found", async () => {
  await addHistory();
  const server = await startTimestampServer();
  await anchorHead(db, { ...OFF, timestampUrl: server.url });
  await ownerPool.query(`BEGIN; ALTER TABLE history_entries DISABLE TRIGGER USER;
    DELETE FROM history_entries WHERE seq = 2; ALTER TABLE history_entries ENABLE TRIGGER USER; COMMIT`);
  expect((await verifyHistory(db)).problems).toEqual(["Entry 2, which was confirmed by 127.0.0.1, is missing."]);
  await ownerPool.query(`BEGIN; ALTER TABLE history_anchors DISABLE TRIGGER USER;
    UPDATE history_anchors SET proof = 'AAAA'; ALTER TABLE history_anchors ENABLE TRIGGER USER; COMMIT`);
  expect((await verifyHistory(db)).problems).toContain("The proof of 127.0.0.1 for entry 2 is damaged.");
});

test("proofs can only be added, and only admins and approvers see them", async () => {
  await addHistory();
  await anchorHead(db, { ...OFF, timestampUrl: (await startTimestampServer()).url });
  for (const statement of [sql`UPDATE history_anchors SET hash = ''`, sql`DELETE FROM history_anchors`]) {
    expect(await failureCode(db.execute(statement))).toBe("42501");
    expect(await ownerDb.execute(statement).catch(databaseError)).toMatchObject({ message: "history is append-only" });
  }
  await expect(listProofs(db, await makeUser("viewer"))).rejects.toThrow(PermissionDenied);
});

const runCommand = (settings: Record<string, string>) => runScript("scripts/anchor-history.ts", settings);

test("the command reports what it did", async () => {
  // The command is a program of its own, so it always has the real time.
  vi.useRealTimers();
  await addHistory();
  expect(await runCommand({})).toEqual({ code: 0, output: expect.stringContaining("No outside proofs are switched on") });
  const server = await startTimestampServer();
  expect(await runCommand({ TIMESTAMP_URL: server.url })).toEqual({ code: 0, output: expect.stringContaining("added") });
  const broken = await startServer(() => ({ status: 500 }));
  await addHistory();
  expect(await runCommand({ TIMESTAMP_URL: broken.url })).toMatchObject({ code: 1 });
}, 30_000);

const fingerprintOf = async ({ proof, hash }: { proof: string; hash: string }) =>
  (await readTimestamp(Buffer.from(proof, "base64"), hash)).fingerprint;

test("only timestamps with an expected certificate count as confirmed", async () => {
  await addHistory();
  const server = await startTimestampServer();
  await anchorHead(db, { ...OFF, timestampUrl: server.url });
  const [anchor] = await db.select().from(historyAnchors);
  const expected = [await fingerprintOf(anchor)];
  const admin = await makeUser("admin");
  expect(await listProofs(db, admin, expected)).toMatchObject([{ state: "confirmed" }]);
  expect((await verifyHistory(db, { timestampSigners: expected })).problems).toEqual([]);

  // Someone else can make a service with the same name, but not with the same certificate.
  const others = ["0".repeat(64)];
  expect(await listProofs(db, admin, others)).toMatchObject([{ state: "unexpected" }]);
  expect((await verifyHistory(db, { timestampSigners: others })).problems).toEqual([
    "The proof of 127.0.0.1 for entry 2 was signed with an unexpected certificate.",
  ]);
  await addHistory();
  const [result] = await anchorHead(db, { ...OFF, timestampUrl: server.url, timestampSigners: others });
  expect(result).toMatchObject({ outcome: "failed", reason: expect.stringContaining(expected[0]) });
  expect(await db.select().from(historyAnchors)).toHaveLength(1);
});

test("a proof that is older than what it proves is found", async () => {
  await addHistory();
  const past = new Date(Date.now() - 300 * 86_400_000);
  const answer = await createTimestampService({ validFrom: new Date(past.getTime() - 86_400_000) });
  const server = await startServer(async ({ body }) => ({ body: await answer(body, past) }));
  // The app itself does not accept such a proof, because it could never be replaced.
  const [result] = await anchorHead(db, { ...OFF, timestampUrl: server.url });
  expect(result).toMatchObject({ outcome: "failed", reason: expect.stringContaining("clock") });
  const [{ seq, hash }] = await db.select().from(historyEntries).where(eq(historyEntries.seq, 2));
  const proof = (await requestTimestamp(server.url, hash)).toString("base64");
  await db.insert(historyAnchors).values({ seq, hash, proof, method: "rfc3161", provider: "127.0.0.1", createdAt: new Date() });
  expect((await verifyHistory(db)).problems).toEqual([
    "Entries up to 2 are dated later than the proof of 127.0.0.1 that covers them.",
  ]);
});

test("no timestamp is stored while entries are dated later than it, because it could never be replaced", async () => {
  const server = await startTimestampServer();
  const settings = { ...OFF, timestampUrl: server.url };
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 60 * 60_000 });
  try {
    await addHistory();
  } finally {
    vi.useRealTimers();
  }
  // The newest entry is right, but the proof would also cover the ones before.
  await addHistory();
  expect(await anchorHead(db, settings)).toMatchObject([
    { outcome: "failed", reason: expect.stringContaining("dated later than now") },
  ]);
  expect(await db.select().from(historyAnchors)).toEqual([]);
  expect((await verifyHistory(db)).problems).toEqual([]);
});

test("no timestamp is stored that is too early for the entries, even if both clocks are only a little wrong", async () => {
  const start = Date.now();
  const minutes = (count: number) => new Date(start + count * 60_000);
  const answer = await createTimestampService();
  const server = await startServer(async ({ body }) => ({ body: await answer(body, minutes(-6)) }));
  vi.useFakeTimers({ toFake: ["Date"], now: minutes(8) });
  onTestFinished(() => void vi.useRealTimers());
  await addHistory();
  // Not the real time, because all tests can run with a shifted clock.
  vi.setSystemTime(minutes(0));
  // Our own clock can be right, so the message must not blame it.
  expect(await anchorHead(db, { ...OFF, timestampUrl: server.url })).toMatchObject([
    { outcome: "failed", reason: expect.stringContaining("The clock of the timestamp service is behind") },
  ]);
  expect(await db.select().from(historyAnchors)).toEqual([]);
});

test("saved output of the commands finds removed entries and proofs", async () => {
  // The command is a program of its own, so it always has the real time.
  vi.useRealTimers();
  await addHistory();
  const server = await startTimestampServer();
  const { output } = await runCommand({ TIMESTAMP_URL: server.url });
  const [saved] = output.match(/\b2:[0-9a-f]{64}\b/) ?? [];
  expect(saved).toBeTruthy();
  expect(await runScript("scripts/verify-history.ts", {}, saved!)).toMatchObject({ code: 0 });
  await ownerPool.query(`BEGIN; ALTER TABLE history_entries DISABLE TRIGGER USER; ALTER TABLE history_anchors DISABLE TRIGGER USER;
    DELETE FROM history_anchors; DELETE FROM history_entries WHERE seq = 2;
    ALTER TABLE history_entries ENABLE TRIGGER USER; ALTER TABLE history_anchors ENABLE TRIGGER USER; COMMIT`);
  expect(await runScript("scripts/verify-history.ts", {})).toMatchObject({ code: 0 });
  expect(await runScript("scripts/verify-history.ts", {}, saved!)).toMatchObject({
    code: 1,
    output: expect.stringContaining("Entry 2 from the saved output is missing."),
  });
  expect(await runScript("scripts/verify-history.ts", {}, "nonsense")).toMatchObject({
    code: 1,
    output: expect.stringContaining("Usage"),
  });
}, 40_000);

test("after one block, other calendars are asked for a week more", async () => {
  await addHistory();
  const [first, second, third] = [await startCalendar(), await startCalendar(), await startCalendar()];
  const settings = { ...OFF, blockchain: throughCalendars(first.url, second.url, third.url) };
  await anchorHead(db, settings);
  first.confirm();
  expect(await outcomes(settings)).toEqual(["opentimestamps current", "opentimestamps completed"]);
  expect(await outcomes(settings)).toEqual(["opentimestamps current"]);
  // The first block could be wrong, which only a comparison with the blockchain shows.
  second.confirm();
  expect(await outcomes(settings)).toEqual(["opentimestamps current", "opentimestamps completed"]);
  const [{ detail }] = await listProofs(db, await makeUser("admin"));
  expect(detail.match(/Bitcoin block \d+, merkle root [0-9a-f]{64}/g)).toHaveLength(2);

  await ownerPool.query(`BEGIN; ALTER TABLE history_anchors DISABLE TRIGGER USER;
    UPDATE history_anchors SET created_at = created_at - interval '8 days'; ALTER TABLE history_anchors ENABLE TRIGGER USER; COMMIT`);
  third.confirm();
  const before = third.requests.length;
  expect(await outcomes(settings)).toEqual(["opentimestamps current"]);
  expect(third.requests).toHaveLength(before);
});
