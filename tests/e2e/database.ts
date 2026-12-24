import { createDb } from "@/db/client";
import { modelVersions, models, versionComponents } from "@/db/schema";
import type { Origin, Risk, Role, Status } from "@/domain/lifecycle";
import { componentKey, type Component } from "@/domain/vulnerabilities/component";
import { users } from "@/db/auth-schema";
import { saveComponents } from "@/services/components";
import { syncFindings } from "@/services/finding-sync";
import type { Advisory } from "@/sources/source";
import { record } from "@/services/history";
import { getVersion } from "@/services/registry";
import { snapshotOf } from "@/services/snapshot";
import { createUser } from "@/services/users";
import { eq } from "drizzle-orm";
import { E2E_DATABASE, requireSetting, withDatabase } from "../integration/databases";
import { FULL_CARD } from "../full-card";

export const PASSWORD = "correct horse battery";
export const emailOf = (role: Role): string => `${role}@example.test`;

/** Tests write directly through the owner account, so that they can create any state. */
export const { db: ownerDb, pool: ownerPool } = createDb(
  withDatabase(requireSetting("DATABASE_OWNER_URL"), E2E_DATABASE),
);

let counter = 0;
/** A name that no other test uses, because all tests share one database. */
export function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix} ${process.env.TEST_WORKER_INDEX}-${counter}-${Date.now().toString(36)}`;
}

export async function makeUser(role: Role): Promise<{ id: string; email: string; name: string }> {
  const name = uniqueName("Person");
  const email = `${name.replaceAll(" ", ".").toLowerCase()}@example.test`;
  return { id: await createUser(ownerDb, null, { email, name, password: PASSWORD, role }), email, name };
}

export async function userId(role: Role): Promise<string> {
  const [user] = await ownerDb.select({ id: users.id }).from(users).where(eq(users.email, emailOf(role)));
  return user.id;
}

export type SeedVersion = Readonly<{
  name: string;
  label: string;
  status: Status;
  risk: Risk;
  origin: Origin;
  provider: string | null;
  conditions: string | null;
  expiresOn: string;
  purpose: string;
}>;

/** Only a version whose history contains the submitted card can be approved. */
async function addHistory(versionId: string, actorId: string): Promise<void> {
  const version = await getVersion(ownerDb, versionId);
  const entry = { actorId, modelId: version.model.id, versionId };
  await ownerDb.transaction((tx) => record(tx, { ...entry, action: "create" }));
  await ownerDb.transaction((tx) => record(tx, { ...entry, action: "submit", snapshot: snapshotOf(version) }));
}

/** Adds a model with one version, owned by the shared model owner. Returns the version's id. */
export async function seedVersion(over: Partial<SeedVersion> = {}): Promise<string> {
  const status = over.status ?? "draft";
  const hasApproval = status === "approved" || status === "expired" || status === "retired";
  const owner = await userId("model_owner");
  const [model] = await ownerDb
    .insert(models)
    .values({
      name: over.name ?? uniqueName("Model"),
      ownerId: owner,
      origin: over.origin ?? "in_house",
      provider: over.provider,
    })
    .returning({ id: models.id });
  const [version] = await ownerDb
    .insert(modelVersions)
    .values({
      ...FULL_CARD,
      ...(over.purpose === undefined ? {} : { purpose: over.purpose }),
      modelId: model.id,
      label: over.label ?? "1.0",
      risk: over.risk ?? "low",
      status: status === "expired" ? "approved" : status,
      submitterId: status === "draft" ? null : owner,
      approverId: hasApproval ? await userId("approver") : null,
      approvedAt: hasApproval ? new Date("2020-01-01T10:00:00Z") : null,
      expiresOn: hasApproval ? (over.expiresOn ?? (status === "expired" ? "2020-06-30" : "2999-12-31")) : null,
      conditions: over.conditions,
      createdAt: new Date(),
    })
    .returning({ id: modelVersions.id });
  if (status === "in_review") await addHistory(version.id, owner);
  return version.id;
}

const PACKAGE: Component = {
  type: "pypi",
  name: "torch",
  version: "2.5.0",
  release: null,
  sourceName: null,
  sourceVersion: null,
  isInternal: false,
};

export const advisory = (id: string, over: Partial<Advisory> = {}): Advisory => ({
  id,
  aliases: [],
  summary: `Problem ${id}`,
  severity: "high",
  isExploited: false,
  isMalicious: false,
  fixedIn: [],
  url: `https://osv.dev/vulnerability/${id}`,
  ...over,
});

/** Gives a draft one package, as its owner. */
export async function seedComponents(versionId: string, count = 1): Promise<void> {
  const { revision, model } = await getVersion(ownerDb, versionId);
  const actor = { id: model.ownerId, role: "model_owner" } as const;
  const more = Array.from({ length: count - 1 }, (_, i) => ({ ...PACKAGE, name: `package-${i}` }));
  await saveComponents(ownerDb, actor, versionId, { components: [PACKAGE, ...more], file: null, expectedRevision: revision });
}

/** Stores what a check of this one version would. A real one would also change the versions of other tests. */
export async function seedCheck(versionId: string, advisories: readonly Advisory[], now = new Date()): Promise<void> {
  const component = { key: componentKey(PACKAGE), name: PACKAGE.name, version: PACKAGE.version, advisories };
  await ownerDb.transaction(async (tx) => {
    await syncFindings(tx, versionId, "OSV", [component], now);
    await tx.update(versionComponents).set({ checkedAt: now }).where(eq(versionComponents.versionId, versionId));
    await tx.update(modelVersions).set({ vulnerabilitiesCheckedAt: now }).where(eq(modelVersions.id, versionId));
  });
}

/** A draft with one package that has these vulnerabilities. */
export async function seedFindings(advisories: readonly Advisory[], over: Partial<SeedVersion> = {}): Promise<string> {
  const versionId = await seedVersion(over);
  await seedComponents(versionId);
  await seedCheck(versionId, advisories);
  return versionId;
}
