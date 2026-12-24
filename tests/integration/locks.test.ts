import { sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { listFindings } from "@/services/finding-queries";
import { suggestionsFor, takeOver } from "@/services/finding-takeover";
import { addFinding, answerFindings } from "@/services/findings";
import { createVersion, getVersion } from "@/services/registry";
import { changeOwnPassword, createUser, setPassword, updateUser } from "@/services/users";
import { withdraw } from "@/services/workflow";
import { makeListed, python, startOsv } from "./finding-helpers";
import { db, makeDraft, makeUser, ownerPool, submitDraft } from "./helpers";

const HISTORY_LOCK = 4_207_001;
const PASSWORD = "long enough password";

async function waitsForHistory(): Promise<void> {
  for (;;) {
    const { rowCount } = await ownerPool.query(
      `SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND objid = $1
       AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
      [HISTORY_LOCK],
    );
    if (rowCount) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/**
 * Stops an action while it waits to write history, and then does what every other writer does
 * at that point: refer to the same row. If that has to wait too, both would wait for each other.
 */
async function expectNoDeadlock(action: () => Promise<unknown>, table: string, id: string): Promise<void> {
  let running: Promise<unknown> = Promise.resolve();
  const probe = db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${HISTORY_LOCK})`);
    running = action();
    await waitsForHistory();
    await tx.execute(sql`SELECT 1 FROM ${sql.identifier(table)} WHERE id = ${id} FOR KEY SHARE NOWAIT`);
  });
  // The end of this transaction also ends the wait of the action.
  const [result] = await Promise.allSettled([probe.then(() => running), running, probe]);
  expect(result).toMatchObject({ status: "fulfilled" });
}

test("deciding on a version does not block others who write history about it", async () => {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  await submitDraft(owner, versionId);
  await expectNoDeadlock(() => withdraw(db, owner, versionId), "model_versions", versionId);
});

test("a check for vulnerabilities does not block others who write history about the version", async () => {
  const { versionId } = await makeListed(python("torch"));
  const osv = await startOsv({ torch: ["CVE-1"] });
  await expectNoDeadlock(() => osv.check(), "model_versions", versionId);
});

test("a new version does not block others who write history about the model", async () => {
  const owner = await makeUser("model_owner");
  const { model } = await getVersion(db, await makeDraft(owner));
  await expectNoDeadlock(() => createVersion(db, owner, model.id, "2.0"), "models", model.id);
});

test("changes to users do not block what these users write", async () => {
  const admin = {
    id: await createUser(db, null, { email: "a@x.test", name: "A", password: PASSWORD, role: "admin" }),
    role: "admin",
  } as const;
  const other = await createUser(db, admin, { email: "b@x.test", name: "B", password: PASSWORD, role: "viewer" });
  await expectNoDeadlock(() => updateUser(db, admin, other, { role: "approver", isActive: true }), "users", admin.id);
  await expectNoDeadlock(() => updateUser(db, admin, other, { role: "viewer", isActive: true }), "users", other);
  await expectNoDeadlock(() => setPassword(db, admin, other, "another long password"), "users", admin.id);
  await expectNoDeadlock(() => changeOwnPassword(db, admin, PASSWORD, "a third long password"), "users", admin.id);
});

test("answers and findings that are taken over are stored before the history is locked", async () => {
  const { owner, versionId } = await makeListed(python("torch"));
  const osv = await startOsv({ torch: ["CVE-1"] });
  await osv.check();
  const [{ id }] = await listFindings(db, versionId);
  await answerFindings(db, owner, versionId, { findingIds: [id], answer: "affected", reason: "Because" });
  await addFinding(db, owner, versionId, { title: "Repeats secrets", description: "", severity: "high", url: "" });
  const second = await createVersion(db, owner, (await getVersion(db, versionId)).model.id, "2.0");
  await osv.check();
  const { answers, manual } = await suggestionsFor(db, second);
  const chosen = { answerIds: answers.map(({ answerId }) => answerId), findingIds: manual.map((finding) => finding.id) };

  let running: Promise<unknown> = Promise.resolve();
  const written = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${HISTORY_LOCK})`);
    running = takeOver(db, owner, second, chosen);
    await waitsForHistory();
    const { rows } = await ownerPool.query(
      `SELECT DISTINCT relation::regclass::text AS name FROM pg_locks
       WHERE mode = 'RowExclusiveLock' AND relation IN ('findings'::regclass, 'finding_events'::regclass)
       AND pid IN (SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND objid = $1)`,
      [HISTORY_LOCK],
    );
    return rows.map(({ name }) => name).toSorted();
  });
  await running;
  expect(written).toEqual(["finding_events", "findings"]);
});
