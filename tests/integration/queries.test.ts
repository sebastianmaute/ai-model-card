import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { modelVersions, models } from "@/db/schema";
import { NotFound, PermissionDenied } from "@/domain/errors";
import { findingsMark } from "@/domain/vulnerabilities/findings-mark";
import type { Actor, Status } from "@/domain/lifecycle";
import { record } from "@/services/history";
import { defaultFilter, type RegistryFilter } from "@/domain/registry-filter";
import { accountHistory, eligibleOwners, getModel, reviewQueue, search, versionHistory } from "@/services/queries";
import { createVersion, getVersion, saveCard } from "@/services/registry";
import { createUser, updateUser } from "@/services/users";
import { approve, reopen, reject, submit, withdraw } from "@/services/workflow";
import { FULL_CARD, db, makeDraft, makeUser, ownerDb } from "./helpers";

const TODAY = "2027-06-01";

type Seed = Readonly<
  Partial<Pick<typeof models.$inferInsert, "name" | "origin" | "provider">> &
    Partial<Pick<typeof modelVersions.$inferInsert, "risk" | "conditions">> & { status: Status }
>;

/** Writes one model with one version directly, in any status. Approvals expire tomorrow by default. */
async function seed(owner: Actor, over: Seed): Promise<string> {
  const isApproved = over.status === "approved" || over.status === "expired";
  const modelId = randomUUID();
  await ownerDb.insert(models).values({
    id: modelId,
    name: over.name ?? `Model ${modelId}`,
    ownerId: owner.id,
    origin: over.origin ?? "in_house",
    provider: over.provider,
  });
  const [version] = await ownerDb
    .insert(modelVersions)
    .values({
      modelId,
      label: "1.0",
      risk: over.risk ?? "low",
      status: over.status === "expired" ? "approved" : over.status,
      approverId: isApproved ? owner.id : null,
      approvedAt: isApproved ? new Date() : null,
      expiresOn: over.status === "expired" ? "2027-05-31" : isApproved ? "2027-06-01" : null,
      conditions: over.conditions,
      createdAt: new Date(),
    })
    .returning({ id: modelVersions.id });
  return version.id;
}

const find = async (over: Partial<RegistryFilter>) => search(db, { ...defaultFilter, ...over }, TODAY);
const names = async (over: Partial<RegistryFilter>) => (await find(over)).rows.map((row) => row.name).sort();

const ALL: Status[] = ["draft", "in_review", "approved", "rejected", "retired", "expired"];
async function seedEveryStatus(): Promise<void> {
  const owner = await makeUser("model_owner");
  for (const status of ALL) await seed(owner, { status, name: status });
}

test("default shows only currently approved", async () => {
  await seedEveryStatus();
  const result = await find({});
  expect(result.total).toBe(1);
  expect(result.rows).toMatchObject([{ name: "approved", status: "approved", expiresOn: TODAY }]);
});

test("expired filter", async () => {
  await seedEveryStatus();
  expect((await find({ status: "expired" })).rows).toMatchObject([{ name: "expired", status: "expired" }]);
});

test("all returns everything", async () => {
  await seedEveryStatus();
  const { rows, total } = await find({ status: "all" });
  expect(total).toBe(6);
  for (const row of rows) expect(row.status).toBe(row.name);
});

test("text matches name, owner and provider", async () => {
  const [olga, max] = [await makeUser("model_owner", "Olga Ünal"), await makeUser("model_owner", "Max")];
  await seed(olga, { status: "approved", name: "Alpha" });
  await seed(max, { status: "approved", name: "Beta", origin: "third_party", provider: "Acme Ltd" });
  await seed(max, { status: "approved", name: "Gamma" });
  expect(await names({ text: "GAMM" })).toEqual(["Gamma"]);
  expect(await names({ text: "ünal" })).toEqual(["Alpha"]);
  expect(await names({ text: "acme" })).toEqual(["Beta"]);
  expect(await names({ text: "  beta " })).toEqual(["Beta"]);
  expect(await names({ text: "nothing" })).toEqual([]);
});

test("wildcards are literal", async () => {
  const owner = await makeUser("model_owner", "Olga");
  await seed(owner, { status: "approved", name: "100% sure" });
  await seed(owner, { status: "approved", name: "a_b" });
  await seed(owner, { status: "approved", name: "a\\b" });
  expect(await names({ text: "%" })).toEqual(["100% sure"]);
  expect(await names({ text: "_" })).toEqual(["a_b"]);
  expect(await names({ text: "\\" })).toEqual(["a\\b"]);
});

test("risk and origin combine", async () => {
  const owner = await makeUser("model_owner");
  const thirdParty = { origin: "third_party", provider: "Acme" } as const;
  await seed(owner, { status: "approved", name: "both", risk: "high", ...thirdParty });
  await seed(owner, { status: "approved", name: "risk only", risk: "high" });
  await seed(owner, { status: "approved", name: "origin only", risk: "low", ...thirdParty });
  expect(await names({ risk: "high", origin: "third_party" })).toEqual(["both"]);
});

test("paging", async () => {
  const owner = await makeUser("model_owner");
  for (let i = 0; i < 51; i++) await seed(owner, { status: "approved" });
  const [first, second] = [await find({ page: 1 }), await find({ page: 2 })];
  expect([first.rows.length, second.rows.length, first.total, second.total]).toEqual([50, 1, 51, 51]);
  expect(new Set([...first.rows, ...second.rows].map((row) => row.versionId)).size).toBe(51);
});

test("queue is oldest first and marks own work", async () => {
  const [owner, approver, admin] = [
    await makeUser("model_owner"),
    await makeUser("approver"),
    await makeUser("admin"),
  ];
  const [a, b, c] = [await makeDraft(owner), await makeDraft(owner), await makeDraft(owner)];
  await saveCard(db, admin, c, { card: FULL_CARD, risk: "high", expectedRevision: 2 });
  await submit(db, owner, a, { expectedRevision: 2 });
  await submit(db, owner, b, { expectedRevision: 2 });
  await submit(db, owner, c, { expectedRevision: 3 });
  await withdraw(db, owner, a);
  await submit(db, owner, a, { expectedRevision: 2 });
  await makeDraft(owner);

  const queue = await reviewQueue(db, approver);
  expect(queue.map((row) => [row.versionId, row.canDecide])).toEqual([[b, true], [c, true], [a, true]]);
  expect(queue[0]).toMatchObject({ status: "in_review", label: "1.0" });
  // The admin edited one version, and now has the approver role.
  const former = await reviewQueue(db, { id: admin.id, role: "approver" });
  expect(former.map((row) => row.canDecide)).toEqual([true, false, true]);
  const asAdmin = await reviewQueue(db, admin);
  expect(asAdmin.map((row) => row.canDecide)).toEqual([false, false, false]);
});

test("someone who submitted an earlier attempt cannot decide later", async () => {
  const [owner, admin] = [await makeUser("model_owner"), await makeUser("admin")];
  const versionId = await makeDraft(owner);
  await submit(db, admin, versionId, { expectedRevision: 2 });
  await withdraw(db, owner, versionId);
  await submit(db, owner, versionId, { expectedRevision: 2 });
  const former = { id: admin.id, role: "approver" } as const;
  expect(await reviewQueue(db, former)).toMatchObject([{ versionId, canDecide: false }]);
  const input = { expiresOn: "2027-05-31", conditions: null, today: "2027-01-01", expectedRevision: 2, seenFindings: findingsMark([]) };
  await expect(approve(db, former, versionId, input)).rejects.toThrow(PermissionDenied);
});

test("model lists its versions", async () => {
  const [owner, approver] = [await makeUser("model_owner", "Olga"), await makeUser("approver")];
  const first = await makeDraft(owner);
  const { model } = await getVersion(db, first);
  await submit(db, owner, first, { expectedRevision: 2 });
  await approve(db, approver, first, {
    expiresOn: "2027-05-31",
    conditions: "internal data only",
    today: "2027-01-01",
    expectedRevision: 2,
    seenFindings: findingsMark([]),
  });
  const second = await createVersion(db, owner, model.id, "2.0");
  expect(await getModel(db, model.id, TODAY)).toMatchObject({
    id: model.id,
    name: model.name,
    ownerId: owner.id,
    ownerName: "Olga",
    versions: [
      { versionId: second, label: "2.0", status: "draft" },
      { versionId: first, status: "expired", conditions: "internal data only" },
    ],
  });
  await expect(getModel(db, "abc", TODAY)).rejects.toThrow(NotFound);
  await expect(getModel(db, randomUUID(), TODAY)).rejects.toThrow(NotFound);
});

test("version history names people and reasons, newest first", async () => {
  const [owner, approver] = [await makeUser("model_owner", "Olga"), await makeUser("approver", "Anton")];
  const versionId = await makeDraft(owner);
  await submit(db, owner, versionId, { expectedRevision: 2 });
  await reject(db, approver, versionId, { reason: "Too thin", expectedRevision: 2 });
  await reopen(db, owner, versionId);
  const entries = await versionHistory(db, versionId);
  expect(entries.map((entry) => entry.action)).toEqual(["reopen", "reject", "submit", "edit", "create"]);
  expect(entries[1]).toMatchObject({ actorName: "Anton", reason: "Too thin", at: expect.any(Date) });
});

test("history order is stable", async () => {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  const { model } = await getVersion(db, versionId);
  const reasons = Array.from({ length: 20 }, (_, index) => String(index));
  for (const reason of reasons)
    await db.transaction((tx) =>
      record(tx, { versionId, modelId: model.id, actorId: owner.id, action: "edit", reason }),
    );
  const entries = (await versionHistory(db, versionId)).slice(0, 20);
  expect(entries.map((entry) => entry.reason)).toEqual(reasons.toReversed());
});

test("account history shows who was changed and how", async () => {
  const admin = await makeUser("admin", "Ada");
  const id = await createUser(db, null, {
    email: "v@x.test",
    name: "Vera",
    password: "a long enough password",
    role: "viewer",
  });
  await updateUser(db, admin, id, { role: "approver", isActive: false });
  expect(await accountHistory(db, admin)).toMatchObject([
    { action: "update_user", actorName: "Ada", subjectName: "Vera", snapshot: { role: "approver", isActive: false } },
    { action: "create_user", actorName: null, subjectName: "Vera", snapshot: { role: "viewer", isActive: true } },
  ]);
});

test("restricted queries check roles", async () => {
  for (const role of ["viewer", "model_owner"] as const)
    await expect(reviewQueue(db, await makeUser(role))).rejects.toThrow(PermissionDenied);
  for (const role of ["viewer", "model_owner", "approver"] as const)
    await expect(accountHistory(db, await makeUser(role))).rejects.toThrow(PermissionDenied);
});

test("only active model owners and admins can own a model", async () => {
  const admin = await makeUser("admin", "Ada");
  await makeUser("viewer", "Vera");
  await makeUser("approver", "Anton");
  const left = await makeUser("model_owner", "Left");
  const owner = await makeUser("model_owner", "Olga");
  await updateUser(db, admin, left.id, { role: "model_owner", isActive: false });
  expect(await eligibleOwners(db)).toEqual([
    { id: admin.id, name: "Ada" },
    { id: owner.id, name: "Olga" },
  ]);
});
