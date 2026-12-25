import { asc, eq } from "drizzle-orm";
import { expect, onTestFinished, test } from "vitest";
import { historyEntries, modelVersions, models } from "@/db/schema";
import { GENESIS_HASH } from "@/domain/chain";
import { PermissionDenied } from "@/domain/errors";
import { record } from "@/services/history";
import { integrityReport, verifyHistory } from "@/services/integrity";
import { createVersion, getVersion } from "@/services/registry";
import { snapshotOf } from "@/services/snapshot";
import { createUser, setPassword, updateUser } from "@/services/users";
import { reject, reopen, retire, withdraw } from "@/services/workflow";
import { db, makeAdmin, makeApproved, makeDraft, makeUser, ownerPool, submitDraft } from "./helpers";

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
  expect((await verifyHistory(db, { batchSize: 2 })).problems).toEqual([]);
  await tamper("UPDATE history_entries SET conditions = 'none' WHERE action = 'approve'");
  expect((await verifyHistory(db, { batchSize: 2 })).problems).toContain("Entry 4 was changed after it was written.");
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
  ["approver, approver's name", "approver_id = submitter_id"],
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

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

test("an approval by the owner is found, although the chain is correct", async () => {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  await submitDraft(owner, versionId);
  const approvedAt = new Date();
  const expiresOn = day(30);
  // Only needs the rights of the app's own database account.
  await db.transaction(async (tx) => {
    await tx.update(modelVersions).set({ status: "approved", approverId: owner.id, approvedAt, expiresOn });
    const version = await getVersion(tx, versionId);
    const approval = { expiresOn, approvedAt: approvedAt.toISOString(), approverName: "Test model_owner" };
    const snapshot = { ...snapshotOf(version), approval };
    await record(tx, { action: "approve", actorId: owner.id, modelId: version.model.id, versionId, snapshot });
  });
  expect((await verifyHistory(db)).problems).toEqual([
    `Version ${versionId} breaks the rules: "approve" by someone who had worked on this version.`,
  ]);
});

test("a changed name of the approver is found", async () => {
  const { versionId, approver } = await makeApproved();
  await ownerPool.query("UPDATE users SET name = 'Dr. Somebody Else' WHERE id = $1", [approver.id]);
  expect((await verifyHistory(db)).problems).toEqual([
    `Version ${versionId} does not match its history: approver's name.`,
  ]);
});

test("saved command output shows whether the newest entries were removed", async () => {
  await makeApproved();
  const { entries: seq, headHash: hash } = await verifyHistory(db);
  expect((await verifyHistory(db, { saved: { seq, hash } })).problems).toEqual([]);
  expect((await verifyHistory(db, { saved: { seq, hash: "0".repeat(64) } })).problems).toEqual([
    "Entry 4 is not the one from the saved output.",
  ]);
  expect((await verifyHistory(db, { saved: { seq: 9, hash } })).problems).toEqual([
    "Entry 9 from the saved output is missing.",
  ]);
});

const LIMIT = "history_entries_seq_positive";

test.each([0, -1])("an entry before the first one is reported, although nothing points to it: %i", async (seq) => {
  const { approver, versionId } = await makeApproved();
  const { model } = await getVersion(db, versionId);
  const insert = () =>
    ownerPool.query(
      `INSERT INTO history_entries (seq, model_id, version_id, actor_id, action, at, prev_hash, hash)
       VALUES ($1, $2, $3, $4, 'edit', now(), 'x', 'y')`,
      [seq, model.id, versionId, approver.id],
    );
  await expect(insert()).rejects.toMatchObject({ constraint: LIMIT });

  // Someone with full access can remove the limit first.
  await ownerPool.query(`ALTER TABLE history_entries DROP CONSTRAINT ${LIMIT}`);
  onTestFinished(async () => {
    await tamper("DELETE FROM history_entries WHERE seq < 1");
    await ownerPool.query(`ALTER TABLE history_entries ADD CONSTRAINT ${LIMIT} CHECK (seq >= 1)`);
  });
  await insert();
  expect((await verifyHistory(db)).problems).toEqual([`Entry ${seq} does not belong to the chain, which begins with entry 1.`]);
});

test.each(["NULL", "'{}'", `'{"role": "king", "isActive": true}'`])(
  "a damaged account is reported, and does not stop the check: %s",
  async (snapshot) => {
    await makeAdmin();
    await makeApproved();
    await tamper(`UPDATE history_entries SET snapshot = ${snapshot} WHERE seq = 1;
      UPDATE history_entries SET conditions = 'none' WHERE action = 'approve'`);
    const { problems } = await verifyHistory(db);
    expect(problems).toContain("Entry 1 contains an account that cannot be read.");
    expect(problems).toContain("Entry 1 was changed after it was written.");
    expect(problems.join()).toContain("Entry 5 was changed");
  },
);
