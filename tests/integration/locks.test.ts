import { sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { StaleEdit } from "@/domain/errors";
import { saveComponents } from "@/services/components";
import { listFindings } from "@/services/finding-queries";
import { suggestionsFor, takeOver } from "@/services/finding-takeover";
import { addFinding, answerFindings } from "@/services/findings";
import { record } from "@/services/history";
import { SETTINGS_LOCK } from "@/services/locks";
import { createVersion, getVersion } from "@/services/registry";
import { changeSettings, storedSettings } from "@/services/settings";
import { changeOwnPassword, createUser, setPassword, updateUser } from "@/services/users";
import { submit, withdraw } from "@/services/workflow";
import { makeListed, python, startOsv } from "./finding-helpers";
import { db, makeAdmin, makeDraft, makeUser, ownerPool, submitDraft } from "./helpers";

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

/** Waits until another connection has to wait for any lock. */
async function someoneWaits(): Promise<void> {
  for (;;) {
    const { rowCount } = await ownerPool.query(
      "SELECT 1 FROM pg_locks JOIN pg_stat_activity USING (pid) WHERE NOT granted AND datname = current_database()",
    );
    if (rowCount) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Starts an action after someone else changed the version, but before that is saved. */
async function duringAnotherEdit(versionId: string, action: () => Promise<unknown>): Promise<unknown> {
  let running: Promise<unknown> = Promise.resolve();
  await db.transaction(async (tx) => {
    await tx.execute(sql`UPDATE model_versions SET revision = revision + 1 WHERE id = ${versionId}`);
    running = action().catch((error: unknown) => error);
    await someoneWaits();
  });
  return running;
}

test("someone who submits while another person edits sees that edit first", async () => {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  const { revision } = await getVersion(db, versionId);
  expect(await duringAnotherEdit(versionId, () => submit(db, owner, versionId, { expectedRevision: revision }))).toBeInstanceOf(StaleEdit);
});

test("someone who saves components while another person edits sees that edit first", async () => {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  const { revision } = await getVersion(db, versionId);
  const edit = { components: [python("torch")], file: null, expectedRevision: revision };
  expect(await duringAnotherEdit(versionId, () => saveComponents(db, owner, versionId, edit))).toBeInstanceOf(StaleEdit);
});

test("a change of the settings starts with the result of one that is just being saved", async () => {
  const admin = await makeAdmin();
  const url = "https://time.example.test";
  let running: Promise<unknown> = Promise.resolve();
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${SETTINGS_LOCK})`);
    const settings = { ...(await storedSettings(tx)), timestampUrl: url };
    await record(tx, { action: "change_settings", actorId: admin.id, snapshot: { settings } });
    running = changeSettings(db, admin, (current) => ({ ...current, certificates: ["PEM"] }));
    await someoneWaits();
  });
  await running;
  expect(await storedSettings(db)).toMatchObject({ timestampUrl: url, certificates: ["PEM"] });
});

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
