import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { historyEntries, modelVersions } from "@/db/schema";
import { users } from "@/db/auth-schema";
import { emptyCard } from "@/domain/card";
import { emptyDetails } from "@/domain/details";
import { InvalidTransition, NotFound, PermissionDenied, StaleEdit } from "@/domain/errors";
import type { StoredStatus } from "@/domain/lifecycle";
import { createModel, createVersion, factsOf, getVersion, saveCard } from "@/services/registry";
import { createUser, updateUser } from "@/services/users";
import { FULL_CARD, db, makeDraft, makeUser, ownerDb } from "./helpers";

const input = (ownerId: string) => ({
  name: "Mail sorter",
  origin: "in_house" as const,
  provider: null,
  ownerId,
  label: "1.0",
  risk: "medium" as const,
});

const fieldError = (name: string) => ({ fields: { [name]: expect.any(String) } });

test("owner creates model with first draft", async () => {
  const owner = await makeUser("model_owner", "Olga");
  const { modelId, versionId } = await createModel(db, owner, input(owner.id));
  expect(await getVersion(db, versionId)).toMatchObject({
    id: versionId,
    label: "1.0",
    risk: "medium",
    status: "draft",
    revision: 1,
    card: emptyCard,
    approverName: null,
    model: { id: modelId, name: "Mail sorter", origin: "in_house", provider: null, ownerId: owner.id, ownerName: "Olga" },
  });
  const entries = await db.select().from(historyEntries);
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ action: "create", actorId: owner.id, modelId, versionId });
});

test.each(["viewer", "approver"] as const)("viewer and approver cannot create: %s", async (role) => {
  const actor = await makeUser(role);
  await expect(createModel(db, actor, input(actor.id))).rejects.toThrow(PermissionDenied);
  const versionId = await makeDraft(await makeUser("model_owner"));
  const { model } = await getVersion(db, versionId);
  await expect(createVersion(db, actor, model.id, "2.0")).rejects.toThrow(PermissionDenied);
});

test("model owner cannot create for someone else", async () => {
  const [owner, other, admin] = [await makeUser("model_owner"), await makeUser("model_owner"), await makeUser("admin")];
  await expect(createModel(db, owner, input(other.id))).rejects.toThrow(PermissionDenied);
  const { versionId } = await createModel(db, admin, input(other.id));
  expect((await getVersion(db, versionId)).model.ownerId).toBe(other.id);
});

test("owner must be an active model owner or admin", async () => {
  const admin = await makeUser("admin");
  const viewer = await makeUser("viewer");
  const left = await makeUser("model_owner");
  await updateUser(db, admin, left.id, { role: "model_owner", isActive: false });
  for (const ownerId of [viewer.id, left.id, crypto.randomUUID(), "abc"])
    await expect(createModel(db, admin, input(ownerId))).rejects.toMatchObject(fieldError("ownerId"));
});

test("third-party model needs a provider", async () => {
  const owner = await makeUser("model_owner");
  const thirdParty = { ...input(owner.id), origin: "third_party" as const };
  for (const provider of [null, "  "])
    await expect(createModel(db, owner, { ...thirdParty, provider })).rejects.toMatchObject(fieldError("provider"));
  const { versionId } = await createModel(db, owner, { ...thirdParty, provider: "Acme" });
  expect((await getVersion(db, versionId)).model.provider).toBe("Acme");
});

test("name, label and risk are required", async () => {
  const owner = await makeUser("model_owner");
  const bad = { ...input(owner.id), name: " ", label: "", risk: "extreme" as never };
  await expect(createModel(db, owner, bad)).rejects.toMatchObject({
    fields: { name: expect.any(String), label: expect.any(String), risk: expect.any(String) },
  });
});

test("duplicate names and labels are refused", async () => {
  const owner = await makeUser("model_owner");
  const { modelId } = await createModel(db, owner, input(owner.id));
  await expect(createModel(db, owner, { ...input(owner.id), name: "MAIL sorter " })).rejects.toMatchObject(
    fieldError("name"),
  );
  await expect(createVersion(db, owner, modelId, " 1.0")).rejects.toMatchObject(fieldError("label"));
});

test("new version copies the latest card and risk", async () => {
  const owner = await makeUser("model_owner");
  const approver = await makeUser("approver");
  const first = await makeDraft(owner);
  const { model } = await getVersion(db, first);
  await ownerDb
    .update(modelVersions)
    .set({
      status: "approved",
      risk: "high",
      approverId: approver.id,
      approvedAt: new Date(),
      expiresOn: "2099-01-01",
      conditions: "internal data only",
      submitterId: owner.id,
    })
    .where(eq(modelVersions.id, first));

  const second = await createVersion(db, owner, model.id, "2.0");
  expect(await getVersion(db, second)).toMatchObject({
    label: "2.0",
    card: FULL_CARD,
    risk: "high",
    status: "draft",
    revision: 1,
    submitterId: null,
    approverId: null,
    approvedAt: null,
    expiresOn: null,
    conditions: null,
  });

  await saveCard(db, owner, second, { card: { ...FULL_CARD, purpose: "Newer" }, risk: "low", expectedRevision: 1 });
  const third = await createVersion(db, owner, model.id, "3.0");
  expect(await getVersion(db, third)).toMatchObject({ risk: "low", card: { purpose: "Newer" } });
});

test.each(["in_review", "approved", "rejected", "retired"] as StoredStatus[])(
  "only drafts can be edited: %s",
  async (status) => {
    const owner = await makeUser("model_owner");
    const versionId = await makeDraft(owner);
    await ownerDb
      .update(modelVersions)
      .set({ status, approverId: owner.id, approvedAt: new Date(), expiresOn: "2099-01-01" })
      .where(eq(modelVersions.id, versionId));
    const edit = { card: emptyCard, risk: "low" as const, expectedRevision: 2 };
    await expect(saveCard(db, owner, versionId, edit)).rejects.toThrow(InvalidTransition);
    expect((await getVersion(db, versionId)).card).toEqual(FULL_CARD);
  },
);

test("only the owner or an admin edits", async () => {
  const versionId = await makeDraft(await makeUser("model_owner"));
  const edit = { card: emptyCard, risk: "low" as const, expectedRevision: 2 };
  for (const role of ["model_owner", "approver", "viewer"] as const)
    await expect(saveCard(db, await makeUser(role), versionId, edit)).rejects.toThrow(PermissionDenied);
});

test("stale save is refused", async () => {
  const owner = await makeUser("model_owner");
  const { versionId } = await createModel(db, owner, input(owner.id));
  const edit = (purpose: string) => ({
    card: { ...emptyCard, purpose },
    risk: "low" as const,
    expectedRevision: 1,
  });
  await saveCard(db, owner, versionId, edit("first"));
  await expect(saveCard(db, owner, versionId, edit("second"))).rejects.toThrow(StaleEdit);
  expect(await getVersion(db, versionId)).toMatchObject({ revision: 2, card: { purpose: "first" } });
});

test("simultaneous saves keep exactly one", async () => {
  const owner = await makeUser("model_owner");
  const { versionId } = await createModel(db, owner, input(owner.id));
  const results = await Promise.allSettled(
    ["a", "b"].map((purpose) =>
      saveCard(db, owner, versionId, { card: { ...emptyCard, purpose }, risk: "low", expectedRevision: 1 }),
    ),
  );
  expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
});

test("editors come from history", async () => {
  const [owner, admin] = [await makeUser("model_owner"), await makeUser("admin")];
  const versionId = await makeDraft(owner);
  expect((await factsOf(db, versionId)).editorIds).toEqual(new Set([owner.id]));
  await saveCard(db, admin, versionId, { card: emptyCard, risk: "low", expectedRevision: 2 });
  expect(await factsOf(db, versionId)).toEqual({
    status: "draft",
    ownerId: owner.id,
    submitterId: null,
    editorIds: new Set([owner.id, admin.id]),
  });
});

test("card text with a character the database cannot store is cleaned", async () => {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  const card = { ...FULL_CARD, purpose: "a\u0000b" };
  await saveCard(db, owner, versionId, { card, risk: "low", expectedRevision: 2 });
  expect((await getVersion(db, versionId)).card.purpose).toBe("ab");
});

test("malformed id is not found", async () => {
  const owner = await makeUser("model_owner");
  await expect(getVersion(db, "abc")).rejects.toThrow(NotFound);
  await expect(getVersion(db, crypto.randomUUID())).rejects.toThrow(NotFound);
  await expect(createVersion(db, owner, "abc", "1")).rejects.toThrow(NotFound);
});

const DETAILS = {
  license: "Apache-2.0",
  baseModel: "Llama 3",
  datasets: "Mail 2025 https://x.test/d",
  downloadUrl: "https://x.test/model.bin",
  sha256: "AB".repeat(32),
  logLocation: "Central log server",
  logRetentionMonths: 12,
};

test("details are checked", async () => {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  const save = (details: object) =>
    saveCard(db, owner, versionId, {
      card: FULL_CARD,
      risk: "low",
      expectedRevision: 2,
      details: { ...emptyDetails, ...details },
    });
  for (const [field, value] of [
    ["downloadUrl", "javascript:alert(1)"],
    ["downloadUrl", "models/mail.bin"],
    ["sha256", "abc"],
    ["sha256", "zz".repeat(32)],
    ["logRetentionMonths", 0],
    ["logRetentionMonths", 1.5],
  ] as const)
    await expect(save({ [field]: value }), `${field} ${value}`).rejects.toMatchObject(fieldError(`details.${field}`));
  await save({});
  expect((await getVersion(db, versionId)).details).toEqual(emptyDetails);
});

test("details are copied to new versions, and kept when a save does not mention them", async () => {
  const owner = await makeUser("model_owner");
  const first = await makeDraft(owner);
  const edit = { card: FULL_CARD, risk: "low" as const };
  await saveCard(db, owner, first, { ...edit, expectedRevision: 2, details: DETAILS });
  await saveCard(db, owner, first, { ...edit, expectedRevision: 3 });
  const saved = { ...DETAILS, sha256: "ab".repeat(32) };
  const { details, model } = await getVersion(db, first);
  expect(details).toEqual(saved);
  expect((await getVersion(db, await createVersion(db, owner, model.id, "2.0"))).details).toEqual(saved);
});

test("names cannot contain characters that hide or reverse text", async () => {
  const owner = await makeUser("model_owner");
  const { versionId } = await createModel(db, owner, {
    name: "Credit\u202e gnirocs\nnew\u200f",
    origin: "third_party",
    provider: "A\u2066cme",
    ownerId: owner.id,
    label: "\u200e1.0",
    risk: "low",
  });
  const { model, label } = await getVersion(db, versionId);
  expect([model.name, model.provider, label]).toEqual(["Credit gnirocs new", "Acme", "1.0"]);
  await expect(createVersion(db, owner, model.id, "\u202e")).rejects.toMatchObject({ fields: { label: "Enter a version." } });

  const id = await createUser(db, null, { email: "r@x.test", name: "Ada\u202e nimdA", password: "long enough password", role: "viewer" });
  const [user] = await db.select({ name: users.name }).from(users).where(eq(users.id, id));
  expect(user.name).toBe("Ada nimdA");
});

test.each(["\u200b", "\u200c", "\u200d", "\u2060", "\ufeff", "\u00ad", "\u180e", "\u3164", "\u2800"])(
  "invisible characters are removed from names (%j)",
  async (hidden) => {
    const owner = await makeUser("model_owner");
    const { versionId } = await createModel(db, owner, { ...input(owner.id), name: `Credit${hidden}\u00a0Mo${hidden}del` });
    expect((await getVersion(db, versionId)).model.name).toBe("Credit Model");
    await expect(createModel(db, owner, { ...input(owner.id), name: hidden })).rejects.toMatchObject(fieldError("name"));
  },
);

test("characters that Persian words and emoji need stay in names", async () => {
  const owner = await makeUser("model_owner");
  const name = "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645 \u{1f469}\u200d\u{1f4bb} \u2764\ufe0f";
  const { versionId } = await createModel(db, owner, { ...input(owner.id), name });
  expect((await getVersion(db, versionId)).model.name).toBe(name);
});
