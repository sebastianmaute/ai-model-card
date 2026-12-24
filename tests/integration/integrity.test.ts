import { asc, eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { historyEntries, models } from "@/db/schema";
import { GENESIS_HASH } from "@/domain/chain";
import { PermissionDenied } from "@/domain/errors";
import type { Actor } from "@/domain/lifecycle";
import { integrityReport, verifyHistory } from "@/services/integrity";
import { createVersion, getVersion } from "@/services/registry";
import { createUser, setPassword, updateUser } from "@/services/users";
import { approve, reject, reopen, retire, submit, withdraw } from "@/services/workflow";
import { db, makeDraft, makeUser, ownerPool } from "./helpers";

const DAY_MS = 24 * 60 * 60 * 1000;
const day = (offset: number) => new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);

async function submitDraft(owner: Actor, versionId: string): Promise<void> {
  await submit(db, owner, versionId, { expectedRevision: (await getVersion(db, versionId)).revision });
}

async function makeApproved(): Promise<{ owner: Actor; approver: Actor; versionId: string }> {
  const owner = await makeUser("model_owner");
  const approver = await makeUser("approver");
  const versionId = await makeDraft(owner);
  await submitDraft(owner, versionId);
  const { revision } = await getVersion(db, versionId);
  await approve(db, approver, versionId, {
    expiresOn: day(30),
    conditions: "internal only",
    today: day(0),
    expectedRevision: revision,
  });
  return { owner, approver, versionId };
}

/** What someone with full access to the database could do. */
const tamper = (statement: string) =>
  ownerPool.query(`BEGIN; ALTER TABLE history_entries DISABLE TRIGGER USER; ${statement};
    ALTER TABLE history_entries ENABLE TRIGGER USER; COMMIT`);

const entries = () => db.select().from(historyEntries).orderBy(asc(historyEntries.seq));

test("an empty history is intact", async () =>
  expect(await verifyHistory(db)).toEqual({ entries: 0, headHash: GENESIS_HASH, problems: [] }));

test("chain is intact after normal use", async () => {
  const { owner, approver, versionId } = await makeApproved();
  await retire(db, owner, versionId, { reason: "Größe 🚀 \ud800 \u0000 \r\n done" });
  const { model } = await getVersion(db, versionId);
  const second = await createVersion(db, owner, model.id, "2.0");
  await submitDraft(owner, second);
  await withdraw(db, owner, second);
  await submitDraft(owner, second);
  await reject(db, approver, second, {
    reason: "Not yet",
    expectedRevision: (await getVersion(db, second)).revision,
  });
  await reopen(db, owner, second);

  const admin = { id: await createUser(db, null, { email: "a@x.test", name: "A", password: "long enough password", role: "admin" }), role: "admin" } as const;
  const other = await createUser(db, admin, { email: "b@x.test", name: "B", password: "long enough password", role: "viewer" });
  await updateUser(db, admin, other, { role: "approver", isActive: true });
  await setPassword(db, admin, other, "another long password");

  const all = await entries();
  expect(all.map((entry) => entry.seq)).toEqual(all.map((_, index) => index + 1));
  expect(await verifyHistory(db)).toEqual({ entries: all.length, headHash: all.at(-1)!.hash, problems: [] });
});

test("simultaneous entries form one chain", async () => {
  const owner = await makeUser("model_owner");
  await Promise.all(Array.from({ length: 10 }, () => makeDraft(owner)));
  const result = await verifyHistory(db);
  expect(result.problems).toEqual([]);
  expect(result.entries).toBe(20);
});

test("history longer than one batch is checked to the end", async () => {
  const { versionId } = await makeApproved();
  expect((await verifyHistory(db, 2)).problems).toEqual([]);
  await tamper("UPDATE history_entries SET conditions = 'none' WHERE action = 'approve'");
  expect((await verifyHistory(db, 2)).problems).toContain("Entry 4 was changed after it was written.");
  expect(versionId).toBeTruthy();
});

test.each([
  ["a changed condition", "UPDATE history_entries SET conditions = 'none' WHERE action = 'approve'", "Entry 4 was changed"],
  [
    "a changed snapshot",
    `UPDATE history_entries SET snapshot = jsonb_set(snapshot, '{purpose}', '"other"') WHERE action = 'submit'`,
    "Entry 3 was changed",
  ],
  ["a changed time", "UPDATE history_entries SET at = at - interval '1 day' WHERE seq = 2", "Entry 2 was changed"],
  ["a changed person", "UPDATE history_entries SET actor_id = NULL WHERE seq = 4", "Entry 4 was changed"],
  ["a deleted entry", "DELETE FROM history_entries WHERE seq = 2", "Entry 2 is missing"],
  [
    "two swapped entries",
    `UPDATE history_entries SET seq = 99 WHERE seq = 2; UPDATE history_entries SET seq = 2 WHERE seq = 3;
     UPDATE history_entries SET seq = 3 WHERE seq = 99`,
    "Entry 2 does not continue",
  ],
])("tampering is found: %s", async (_name, statement, problem) => {
  await makeApproved();
  await tamper(statement);
  expect((await verifyHistory(db)).problems).toContainEqual(expect.stringContaining(problem));
});

test.each([
  ["status", "status = 'retired'"],
  ["card", "limitations = 'none'"],
  ["card", "sha256 = repeat('0', 64)"],
  ["card", "risk = 'high'"],
  ["card", "label = '9.9'"],
  ["conditions", "conditions = NULL"],
  ["approver", "approver_id = submitter_id"],
  ["expiry date", "expires_on = '2999-01-01'"],
  ["approval time", "approved_at = approved_at - interval '1 day'"],
  ["submitter", "submitter_id = approver_id"],
])("state that does not match history is found: %s (%s)", async (what, change) => {
  const { versionId } = await makeApproved();
  await ownerPool.query(`UPDATE model_versions SET ${change}`);
  expect((await verifyHistory(db)).problems).toEqual([`Version ${versionId} does not match its history: ${what}.`]);
});

test("a renamed model and a version without history are found", async () => {
  const { versionId } = await makeApproved();
  await ownerPool.query("UPDATE models SET name = 'Other'");
  expect((await verifyHistory(db)).problems).toEqual([`Version ${versionId} does not match its history: card.`]);
  await ownerPool.query(
    `INSERT INTO model_versions (id, model_id, label, risk, status, created_at)
     SELECT '3f2b8a52-6f0f-4b6e-9a51-0c3f6c2f7a10', id, 'x', 'low', 'draft', now() FROM models`,
  );
  expect((await verifyHistory(db)).problems).toContain(
    "Version 3f2b8a52-6f0f-4b6e-9a51-0c3f6c2f7a10 has no history.",
  );
});

test("a chain cannot fork", async () => {
  await makeApproved();
  const [first] = await db.select().from(historyEntries).where(eq(historyEntries.seq, 1));
  const [model] = await db.select().from(models);
  const fork = { action: "edit", at: new Date(), modelId: model.id, seq: 50, prevHash: first.prevHash, hash: "x" } as const;
  await expect(db.insert(historyEntries).values(fork)).rejects.toThrow();
});

test("only admins and approvers get the report", async () => {
  for (const role of ["admin", "approver"] as const)
    expect(await integrityReport(db, await makeUser(role))).toMatchObject({ problems: [] });
  for (const role of ["viewer", "model_owner"] as const)
    await expect(integrityReport(db, await makeUser(role))).rejects.toThrow(PermissionDenied);
});
