import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { modelVersions, versionComponents } from "@/db/schema";
import { InvalidTransition, NotFound, PermissionDenied, StaleEdit, ValidationFailed } from "@/domain/errors";
import type { Actor } from "@/domain/lifecycle";
import { componentKey, componentListHash, type Component } from "@/domain/vulnerabilities/component";
import { findingsMark } from "@/domain/vulnerabilities/findings-mark";
import { listComponents } from "@/services/component-rows";
import { saveComponents } from "@/services/components";
import { record } from "@/services/history";
import { verifyHistory } from "@/services/integrity";
import { createVersion, factsOf, getVersion } from "@/services/registry";
import { approve } from "@/services/workflow";
import { db, makeDraft, makeUser, ownerPool, submitDraft } from "./helpers";
import { withinLimit } from "../speed";

const component = (over: Partial<Component> = {}): Component => ({
  type: "pypi",
  name: "torch",
  version: "2.5.0",
  release: null,
  sourceName: null,
  sourceVersion: null,
  isInternal: false,
  ...over,
});
const libssl = component({
  type: "deb",
  name: "libssl3",
  version: "3.0.11-1",
  release: "debian-12",
  sourceName: "openssl",
  sourceVersion: "3.0.11-1",
});
const FILE = { name: "sbom.json", sha256: "b".repeat(64), uploadedAt: "2026-12-24T10:00:00.000Z" };

async function save(actor: Actor, versionId: string, components: Component[], expectedRevision?: number) {
  const { revision } = await getVersion(db, versionId);
  await saveComponents(db, actor, versionId, { components, file: FILE, expectedRevision: expectedRevision ?? revision });
}

const namesOf = async (versionId: string) => (await listComponents(db, versionId)).map(({ name }) => name);
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

async function approveIt(versionId: string): Promise<void> {
  const { revision } = await getVersion(db, versionId);
  const input = { expiresOn: inDays(30), conditions: null, today: inDays(0), expectedRevision: revision, seenFindings: findingsMark([]) };
  await approve(db, await makeUser("approver"), versionId, input);
}

test("a list is stored with its hash and replaced as a whole", async () => {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  await save(owner, versionId, [component(), libssl, component()]);
  const list = [libssl, component()];
  expect(await getVersion(db, versionId)).toMatchObject({
    revision: 3,
    components: { hash: componentListHash(list), count: 2 },
    componentFile: FILE,
    checkedAt: null,
  });
  expect(await listComponents(db, versionId)).toEqual(
    list.map((one) => ({ ...one, key: componentKey(one), checkedAt: null, skipReason: null })),
  );
  await save(owner, versionId, [component({ name: "numpy" })]);
  expect(await namesOf(versionId)).toEqual(["numpy"]);
  await save(owner, versionId, []);
  expect(await getVersion(db, versionId)).toMatchObject({ components: null, componentFile: null });
  expect((await verifyHistory(db)).problems).toEqual([]);
});

test("only the owner and admins can save, and only drafts", async () => {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  for (const role of ["viewer", "approver", "model_owner"] as const) {
    await expect(save(await makeUser(role), versionId, [component()])).rejects.toThrow(PermissionDenied);
  }
  const admin = await makeUser("admin");
  await save(admin, versionId, [component()]);
  expect((await factsOf(db, versionId)).editorIds).toEqual(new Set([owner.id, admin.id]));
  await submitDraft(owner, versionId);
  await expect(save(owner, versionId, [])).rejects.toThrow(InvalidTransition);
  await expect(
    saveComponents(db, owner, "unknown", { components: [], file: null, expectedRevision: 1 }),
  ).rejects.toThrow(NotFound);
});

test("the second of two people who save is refused, and the list of the first stays", async () => {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  const { revision } = await getVersion(db, versionId);
  const names = ["first", "second"];
  const results = await Promise.allSettled(
    names.map((name) => save(owner, versionId, [component({ name })], revision)),
  );
  const winner = results.findIndex(({ status }) => status === "fulfilled");
  expect(results[1 - winner]).toMatchObject({ status: "rejected", reason: expect.any(StaleEdit) });
  expect(await namesOf(versionId)).toEqual([names[winner]]);
});

test("the list is part of what is approved", async () => {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  await save(owner, versionId, [component()]);
  await submitDraft(owner, versionId);
  await ownerPool.query("UPDATE version_components SET version = '9'");
  await expect(approveIt(versionId)).rejects.toThrow(InvalidTransition);
  expect((await verifyHistory(db)).problems).toEqual([
    `Version ${versionId} does not match its history: component list.`,
  ]);
  await ownerPool.query("UPDATE version_components SET version = '2.5.0'");
  await approveIt(versionId);
  expect((await verifyHistory(db)).problems).toEqual([]);

  // Someone who also adjusts the stored hash is still found, because the history has the old one.
  await ownerPool.query("DELETE FROM version_components");
  await ownerPool.query("UPDATE model_versions SET component_hash = NULL, component_count = NULL");
  expect((await verifyHistory(db)).problems).toEqual([`Version ${versionId} does not match its history: card.`]);
});

test("rows without a list are found", async () => {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  await submitDraft(owner, versionId);
  await db.insert(versionComponents).values({ ...component(), versionId, key: "x" });
  await expect(approveIt(versionId)).rejects.toThrow(InvalidTransition);
  expect((await verifyHistory(db)).problems).toEqual([
    `Version ${versionId} does not match its history: component list.`,
  ]);
});

test("a new version gets the list, but has not been checked", async () => {
  const owner = await makeUser("model_owner");
  const first = await makeDraft(owner);
  await save(owner, first, [component(), libssl]);
  const checkedAt = new Date();
  await db.update(modelVersions).set({ vulnerabilitiesCheckedAt: checkedAt }).where(eq(modelVersions.id, first));
  await db.update(versionComponents).set({ checkedAt });
  const before = await getVersion(db, first);
  const second = await createVersion(db, owner, before.model.id, "2.0");
  expect(await getVersion(db, second)).toMatchObject({
    components: before.components,
    componentFile: FILE,
    checkedAt: null,
  });
  const copies = await listComponents(db, second);
  expect(copies.map((one) => [one.name, one.checkedAt])).toEqual([["libssl3", null], ["torch", null]]);
  expect((await verifyHistory(db)).problems).toEqual([]);
});

test("5,000 components are saved quickly, but not more", async () => {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  const many = Array.from({ length: 5_001 }, (_, i) => component({ name: `package-${i}` }));
  await expect(save(owner, versionId, many)).rejects.toThrow(ValidationFailed);
  const start = performance.now();
  await save(owner, versionId, many.slice(1));
  expect(performance.now() - start).toBeLessThan(withinLimit(5_000));
  expect(await namesOf(versionId)).toHaveLength(5_000);
});

test("a changed name or date of the uploaded file is found, also in a copy", async () => {
  const owner = await makeUser("model_owner");
  const first = await makeDraft(owner);
  await save(owner, first, [component()]);
  const second = await createVersion(db, owner, (await getVersion(db, first)).model.id, "2.0");
  expect((await verifyHistory(db)).problems).toEqual([]);
  for (const id of [first, second]) {
    const before = (await getVersion(db, id)).componentFile;
    for (const componentFile of [{ ...FILE, name: "other.json" }, { ...FILE, uploadedAt: "2020-01-01T00:00:00.000Z" }, null]) {
      await db.update(modelVersions).set({ componentFile }).where(eq(modelVersions.id, id));
      expect((await verifyHistory(db)).problems).toEqual([`Version ${id} does not match its history: uploaded file.`]);
    }
    await db.update(modelVersions).set({ componentFile: before }).where(eq(modelVersions.id, id));
  }
});

test("a file that was never uploaded is found, and one from before files were recorded is not a problem", async () => {
  const owner = await makeUser("model_owner");
  const versionId = await makeDraft(owner);
  await db.update(modelVersions).set({ componentFile: FILE }).where(eq(modelVersions.id, versionId));
  expect((await verifyHistory(db)).problems).toEqual([`Version ${versionId} does not match its history: uploaded file.`]);
  await db.update(modelVersions).set({ componentFile: null }).where(eq(modelVersions.id, versionId));
  await save(owner, versionId, []);
  expect((await verifyHistory(db)).problems).toEqual([]);

  const model = (await getVersion(db, versionId)).model;
  const [old] = await db
    .insert(modelVersions)
    .values({ modelId: model.id, label: "old", risk: "low", status: "draft", componentFile: FILE, createdAt: new Date() })
    .returning({ id: modelVersions.id });
  await db.transaction((tx) => record(tx, { action: "create", actorId: owner.id, modelId: model.id, versionId: old.id }));
  expect((await verifyHistory(db)).problems).toEqual([]);
});
