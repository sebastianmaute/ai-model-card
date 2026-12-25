import { asc, eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { users } from "@/db/auth-schema";
import { historyEntries } from "@/db/schema";
import { emptyCard } from "@/domain/card";
import { InvalidTransition, NotFound, PermissionDenied, StaleEdit } from "@/domain/errors";
import type { Actor } from "@/domain/lifecycle";
import { findingsMark } from "@/domain/vulnerabilities/findings-mark";
import { createModel, createVersion, getVersion, saveCard } from "@/services/registry";
import { approve, reject, reopen, retire, submit, withdraw } from "@/services/workflow";
import { FULL_CARD, db, makeDraft, makeUser, ownerDb, ownerPool, submitDraft } from "./helpers";

const TODAY = "2027-01-10";
const decision = (expectedRevision = 2) => ({
  expiresOn: "2027-12-31",
  conditions: null,
  today: TODAY,
  expectedRevision,
  seenFindings: findingsMark([]),
});
const fieldError = (name: string) => ({ fields: { [name]: expect.any(String) } });
const statusOf = async (versionId: string) => (await getVersion(db, versionId)).status;
const historyOf = (versionId: string) =>
  db.select().from(historyEntries).where(eq(historyEntries.versionId, versionId)).orderBy(asc(historyEntries.seq));

async function makeSubmitted(): Promise<{ owner: Actor; approver: Actor; versionId: string }> {
  const [owner, approver] = [await makeUser("model_owner"), await makeUser("approver")];
  const versionId = await makeDraft(owner);
  await submit(db, owner, versionId, { expectedRevision: 2 });
  return { owner, approver, versionId };
}

test("incomplete card cannot be submitted", async () => {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  const card = { ...FULL_CARD, risks: " \n", evaluation: "" };
  await saveCard(db, owner, versionId, { card, risk: "low", expectedRevision: 2 });
  const refusal = await submit(db, owner, versionId, { expectedRevision: 3 }).catch((error) => error);
  expect(Object.keys(refusal.fields).sort()).toEqual(["evaluation", "risks"]);
  expect(await statusOf(versionId)).toBe("draft");
});

test("submit records submitter and snapshot", async () => {
  const { owner, versionId } = await makeSubmitted();
  expect(await getVersion(db, versionId)).toMatchObject({ status: "in_review", submitterId: owner.id });
  const entry = (await historyOf(versionId)).at(-1);
  expect(entry).toMatchObject({ action: "submit", actorId: owner.id });
  expect(entry?.snapshot).toEqual({
    ...FULL_CARD,
    // Written out: details that are added later must be missing here while they are empty.
    license: "",
    baseModel: "",
    datasets: "",
    downloadUrl: "",
    sha256: "",
    logLocation: "",
    logRetentionMonths: null,
    risk: "low",
    label: "1.0",
    model: { name: expect.any(String), origin: "in_house", provider: null, ownerId: owner.id },
  });
});

test("approve records the decision", async () => {
  const { approver, versionId } = await makeSubmitted();
  const before = Date.now();
  await approve(db, approver, versionId, { ...decision(), conditions: " internal data only " });
  const version = await getVersion(db, versionId);
  expect(version).toMatchObject({
    status: "approved",
    approverId: approver.id,
    expiresOn: "2027-12-31",
    conditions: "internal data only",
  });
  expect(version.approvedAt!.getTime()).toBeGreaterThanOrEqual(before);
  expect((await historyOf(versionId)).at(-1)).toMatchObject({
    action: "approve",
    actorId: approver.id,
    conditions: "internal data only",
    snapshot: { ...FULL_CARD, risk: "low", approval: { expiresOn: "2027-12-31", approvedAt: expect.any(String) } },
  });
});

test("blank conditions are stored as none", async () => {
  const { approver, versionId } = await makeSubmitted();
  await approve(db, approver, versionId, { ...decision(), conditions: "  " });
  expect((await getVersion(db, versionId)).conditions).toBeNull();
});

test("expiry must be a real future date", async () => {
  const { approver, versionId } = await makeSubmitted();
  for (const expiresOn of [TODAY, "2026-12-31", "2027-02-30", "31.12.2027", ""])
    await expect(approve(db, approver, versionId, { ...decision(), expiresOn })).rejects.toMatchObject(
      fieldError("expiresOn"),
    );
  await approve(db, approver, versionId, { ...decision(), expiresOn: "2027-01-11" });
  expect(await statusOf(versionId)).toBe("approved");
});

test("reject and retire need a reason", async () => {
  const { owner, approver, versionId } = await makeSubmitted();
  await expect(reject(db, approver, versionId, { reason: " ", expectedRevision: 2 })).rejects.toMatchObject(
    fieldError("reason"),
  );
  await approve(db, approver, versionId, decision());
  await expect(retire(db, owner, versionId, { reason: " " })).rejects.toMatchObject(fieldError("reason"));
  await retire(db, owner, versionId, { reason: "Replaced by 2.0" });
  expect((await historyOf(versionId)).at(-1)).toMatchObject({ action: "retire", reason: "Replaced by 2.0" });
});

test("editor who became approver cannot approve", async () => {
  const [owner, admin] = [await makeUser("model_owner"), await makeUser("admin")];
  const versionId = await makeDraft(owner);
  await saveCard(db, admin, versionId, { card: FULL_CARD, risk: "high", expectedRevision: 2 });
  await submit(db, owner, versionId, { expectedRevision: 3 });
  await ownerDb.update(users).set({ role: "approver" }).where(eq(users.id, admin.id));
  await expect(approve(db, { id: admin.id, role: "approver" }, versionId, decision(3))).rejects.toThrow(
    PermissionDenied,
  );
});

test("owners and admins cannot decide", async () => {
  const { owner, versionId } = await makeSubmitted();
  for (const actor of [owner, await makeUser("admin"), await makeUser("viewer")]) {
    await expect(approve(db, actor, versionId, decision())).rejects.toThrow(PermissionDenied);
    await expect(reject(db, actor, versionId, { reason: "no", expectedRevision: 2 })).rejects.toThrow(
      PermissionDenied,
    );
  }
});

test("outdated page cannot decide", async () => {
  const { owner, approver, versionId } = await makeSubmitted();
  await withdraw(db, owner, versionId);
  const card = { ...FULL_CARD, purpose: "Something else" };
  await saveCard(db, owner, versionId, { card, risk: "low", expectedRevision: 2 });
  await submit(db, owner, versionId, { expectedRevision: 3 });

  await expect(approve(db, approver, versionId, decision(2))).rejects.toThrow(StaleEdit);
  await expect(reject(db, approver, versionId, { reason: "no", expectedRevision: 2 })).rejects.toThrow(StaleEdit);
  expect(await statusOf(versionId)).toBe("in_review");
  const actions = (await historyOf(versionId)).map((entry) => entry.action);
  expect(actions).not.toContain("approve");
  expect(actions).not.toContain("reject");
});

test("outdated page cannot submit", async () => {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  await expect(submit(db, owner, versionId, { expectedRevision: 1 })).rejects.toThrow(StaleEdit);
});

test("simultaneous decisions", async () => {
  const { approver, versionId } = await makeSubmitted();
  const second = await makeUser("approver");
  const results = await Promise.allSettled([
    approve(db, approver, versionId, decision()),
    reject(db, second, versionId, { reason: "no", expectedRevision: 2 }),
  ]);
  const refused = results.filter((result) => result.status === "rejected");
  expect(refused).toHaveLength(1);
  expect(refused[0].reason).toBeInstanceOf(InvalidTransition);
  const decisions = (await historyOf(versionId)).filter((entry) => ["approve", "reject"].includes(entry.action));
  expect(decisions).toHaveLength(1);
});

test("an edit and a submission at the same time never submit unseen text", async () => {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  const results = await Promise.allSettled([
    saveCard(db, owner, versionId, { card: emptyCard, risk: "low", expectedRevision: 2 }),
    submit(db, owner, versionId, { expectedRevision: 2 }),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const version = await getVersion(db, versionId);
  if (version.status === "in_review") expect(version.card).toEqual(FULL_CARD);
});

test("reject, reopen, resubmit, approve", async () => {
  const { owner, approver, versionId } = await makeSubmitted();
  await reject(db, approver, versionId, { reason: "Evaluation is thin", expectedRevision: 2 });
  expect(await statusOf(versionId)).toBe("rejected");
  await reopen(db, owner, versionId);
  await submit(db, owner, versionId, { expectedRevision: 2 });
  await approve(db, approver, versionId, decision());
  expect(await statusOf(versionId)).toBe("approved");
  const entries = await historyOf(versionId);
  expect(entries.map((entry) => entry.action)).toEqual([
    "create",
    "edit",
    "submit",
    "reject",
    "reopen",
    "submit",
    "approve",
  ]);
  expect(entries[3].reason).toBe("Evaluation is thin");
});

test("older version stays approved", async () => {
  const { owner, approver, versionId } = await makeSubmitted();
  await approve(db, approver, versionId, decision());
  const { model } = await getVersion(db, versionId);
  const second = await createVersion(db, owner, model.id, "2.0");
  await submit(db, owner, second, { expectedRevision: 1 });
  await approve(db, approver, second, decision(1));
  expect([await statusOf(versionId), await statusOf(second)]).toEqual(["approved", "approved"]);
});

test("expired version can be retired", async () => {
  const { approver, versionId } = await makeSubmitted();
  await approve(db, approver, versionId, { ...decision(), expiresOn: "2020-01-02", today: "2020-01-01" });
  await retire(db, approver, versionId, { reason: "Expired" });
  expect(await statusOf(versionId)).toBe("retired");
});

test("refused action writes no history", async () => {
  const { owner, approver, versionId } = await makeSubmitted();
  const before = (await historyOf(versionId)).length;
  await Promise.allSettled([
    approve(db, owner, versionId, decision()),
    approve(db, approver, versionId, { ...decision(), expiresOn: TODAY }),
    reopen(db, owner, versionId),
    submit(db, owner, versionId, { expectedRevision: 2 }),
  ]);
  expect(await historyOf(versionId)).toHaveLength(before);
});

test("an approver can be refused for a model they own", async () => {
  const [admin, person] = [await makeUser("admin"), await makeUser("model_owner")];
  const { versionId } = await createModel(db, admin, {
    name: "Own",
    origin: "in_house",
    provider: null,
    ownerId: person.id,
    label: "1",
    risk: "low",
  });
  await saveCard(db, admin, versionId, { card: FULL_CARD, risk: "low", expectedRevision: 1 });
  await submit(db, admin, versionId, { expectedRevision: 2 });
  await expect(approve(db, { id: person.id, role: "approver" }, versionId, decision())).rejects.toThrow(
    PermissionDenied,
  );
});

test("unknown versions are not found", async () => {
  const owner = await makeUser("model_owner");
  await expect(withdraw(db, owner, "abc")).rejects.toThrow(NotFound);
  await expect(withdraw(db, owner, crypto.randomUUID())).rejects.toThrow(NotFound);
});

test("a card that was changed past the app after submitting cannot be approved", async () => {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  await submitDraft(owner, versionId);
  await ownerPool.query("UPDATE model_versions SET risks = 'none'");
  const input = { expiresOn: "2999-12-31", conditions: null, today: "2027-01-01", expectedRevision: 2 };
  await expect(approve(db, await makeUser("approver"), versionId, { ...input, seenFindings: findingsMark([]) })).rejects.toThrow("not the one that was submitted");
  expect((await getVersion(db, versionId)).status).toBe("in_review");
});
