import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { asc, eq, sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { historyAnchors, historyEntries } from "@/db/schema";
import { GENESIS_HASH, contentHash, linkHash } from "@/domain/chain";
import { PermissionDenied } from "@/domain/errors";
import { anchorHead, listProofs, type AnchorSettings } from "@/services/anchors";
import { contentOf } from "@/services/history";
import { verifyHistory } from "@/services/integrity";
import { startServer } from "../local-server";
import { BLOCK_HEIGHT, startCalendar } from "../test-calendar";
import { createTimestampService } from "../timestamp-service";
import { databaseError, db, failureCode, makeDraft, makeUser, ownerDb, ownerPool } from "./helpers";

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
    expect.objectContaining({ seq: 2, method: "rfc3161", state: "confirmed", detail: "Test Timestamp Service (Test CA)" }),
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
  expect(await outcomes(settings)).toEqual(["opentimestamps added", "opentimestamps confirmed"]);
  // Newest first. The pending proof stays stored, but the completed one replaces it here.
  expect(await listProofs(db, viewer)).toMatchObject([
    { seq: 4, state: "pending" },
    { seq: 2, state: "confirmed", detail: expect.stringContaining(`block ${BLOCK_HEIGHT}`) },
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

async function runCommand(settings: Record<string, string>): Promise<{ code: number; output: string }> {
  const args = ["--import", "tsx", "scripts/anchor-history.ts"];
  const env = { ...process.env, TIMESTAMP_URL: "", BLOCKCHAIN_ANCHORING: "off", ...settings };
  try {
    const { stdout, stderr } = await promisify(execFile)(process.execPath, args, { env });
    return { code: 0, output: stdout + stderr };
  } catch (error) {
    const { code, stdout, stderr } = error as { code: number; stdout: string; stderr: string };
    return { code, output: stdout + stderr };
  }
}

test("the command reports what it did", async () => {
  await addHistory();
  expect(await runCommand({})).toEqual({ code: 0, output: expect.stringContaining("No outside proofs are switched on") });
  const server = await startTimestampServer();
  expect(await runCommand({ TIMESTAMP_URL: server.url })).toEqual({ code: 0, output: expect.stringContaining("added") });
  const broken = await startServer(() => ({ status: 500 }));
  await addHistory();
  expect(await runCommand({ TIMESTAMP_URL: broken.url })).toMatchObject({ code: 1 });
}, 30_000);
