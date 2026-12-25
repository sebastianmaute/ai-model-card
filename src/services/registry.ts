import { and, asc, desc, eq, gt, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { users } from "@/db/auth-schema";
import type { Db, DbOrTx } from "@/db/client";
import { historyEntries, models, modelVersions, type ComponentFile } from "@/db/schema";
import { SECTIONS, type Card, type SectionKey } from "@/domain/card";
import { isWebAddress, type Details } from "@/domain/details";
import { InvalidTransition, NotFound, PermissionDenied, StaleEdit, ValidationFailed } from "@/domain/errors";
import {
  ORIGINS,
  RISKS,
  WORK_ACTIONS,
  canManage,
  type Actor,
  type Origin,
  type Risk,
  type StoredStatus,
  type VersionFacts,
} from "@/domain/lifecycle";
import { copyComponents } from "./component-rows";
import { record } from "./history";
import { line, parseId, parseInput, text, violatedUniqueRule } from "./input";

const MAX_NAME_LENGTH = 200;
const MAX_LABEL_LENGTH = 50;
const MAX_SECTION_LENGTH = 100_000;
const MAX_DETAIL_LENGTH = 2_000;
const MAX_DATASETS_LENGTH = 20_000;
const MAX_RETENTION_MONTHS = 1_200;

const label = line(MAX_LABEL_LENGTH).min(1, "Enter a version.");
const risk = z.enum(RISKS, "Choose a risk level.");

const newModel = z
  .object({
    name: line(MAX_NAME_LENGTH).min(1, "Enter a name."),
    origin: z.enum(ORIGINS, "Choose an origin."),
    provider: line(MAX_NAME_LENGTH).nullable(),
    ownerId: z.string(),
    label,
    risk,
  })
  .refine((model) => model.origin !== "third_party" || model.provider, {
    path: ["provider"],
    message: "Enter the provider of this third-party model.",
  });

const card = z.object(
  Object.fromEntries(SECTIONS.map(({ key }) => [key, text(MAX_SECTION_LENGTH)])) as Record<
    SectionKey,
    ReturnType<typeof text>
  >,
);
const detail = text(MAX_DETAIL_LENGTH).trim();
const details = z.object({
  license: detail,
  baseModel: detail,
  datasets: text(MAX_DATASETS_LENGTH).trim(),
  downloadUrl: detail.refine((url) => url === "" || isWebAddress(url), "Enter an address that starts with https://."),
  sha256: detail
    .toLowerCase()
    .refine((hash) => hash === "" || /^[0-9a-f]{64}$/.test(hash), "Enter the 64 hexadecimal digits of the hash."),
  logLocation: detail,
  logRetentionMonths: z
    .int("Enter a whole number of months.")
    .min(1, "Enter at least 1 month.")
    .max(MAX_RETENTION_MONTHS, `Enter at most ${MAX_RETENTION_MONTHS} months.`)
    .nullable(),
});
const cardEdit = z.object({ card, risk, expectedRevision: z.int(), details: details.optional() });

/** Without `details`, a save leaves them as they are. */
export type CardEdit = Readonly<{ card: Card; risk: Risk; expectedRevision: number; details?: Details }>;

export type NewModel = Readonly<{
  name: string;
  origin: Origin;
  provider: string | null;
  ownerId: string;
  label: string;
  risk: Risk;
}>;

export type VersionDetail = Readonly<{
  id: string;
  label: string;
  risk: Risk;
  status: StoredStatus;
  revision: number;
  card: Card;
  details: Details;
  submitterId: string | null;
  approverId: string | null;
  approverName: string | null;
  approvedAt: Date | null;
  expiresOn: string | null;
  conditions: string | null;
  components: Readonly<{ hash: string; count: number }> | null;
  componentFile: ComponentFile | null;
  /** The last time a source was asked about the components. */
  checkedAt: Date | null;
  createdAt: Date;
  model: Readonly<{
    id: string;
    name: string;
    origin: Origin;
    provider: string | null;
    ownerId: string;
    ownerName: string;
  }>;
}>;

const cardOf = (row: Card): Card => ({
  purpose: row.purpose,
  outOfScope: row.outOfScope,
  trainingData: row.trainingData,
  evaluation: row.evaluation,
  limitations: row.limitations,
  risks: row.risks,
  contacts: row.contacts,
});

const detailsOf = (row: Details): Details => ({
  license: row.license,
  baseModel: row.baseModel,
  datasets: row.datasets,
  downloadUrl: row.downloadUrl,
  sha256: row.sha256,
  logLocation: row.logLocation,
  logRetentionMonths: row.logRetentionMonths,
});

async function requireEligibleOwner(db: DbOrTx, ownerId: string): Promise<void> {
  const refusal = new ValidationFailed({ ownerId: "Choose an active model owner or admin." });
  if (!z.guid().safeParse(ownerId).success) throw refusal;
  const [owner] = await db.select().from(users).where(eq(users.id, ownerId));
  if (!owner?.isActive || !(owner.role === "model_owner" || owner.role === "admin")) throw refusal;
}

export async function createModel(
  db: Db,
  actor: Actor,
  input: NewModel,
): Promise<{ modelId: string; versionId: string }> {
  if (!canManage(actor, input.ownerId)) throw new PermissionDenied();
  const model = parseInput(newModel, input);
  try {
    return await db.transaction(async (tx) => {
      await requireEligibleOwner(tx, model.ownerId);
      const [{ modelId }] = await tx
        .insert(models)
        .values({
          name: model.name,
          ownerId: model.ownerId,
          origin: model.origin,
          provider: model.origin === "third_party" ? model.provider : null,
        })
        .returning({ modelId: models.id });
      const [{ versionId }] = await tx
        .insert(modelVersions)
        .values({ modelId, label: model.label, risk: model.risk, status: "draft", createdAt: new Date() })
        .returning({ versionId: modelVersions.id });
      await record(tx, { action: "create", actorId: actor.id, modelId, versionId, snapshot: { componentFile: null } });
      return { modelId, versionId };
    });
  } catch (error) {
    if (violatedUniqueRule(error)) throw new ValidationFailed({ name: "A model with this name already exists." });
    throw error;
  }
}

/** Starts a draft from the card, details, risk and component list of the model's newest version. */
export async function createVersion(db: Db, actor: Actor, modelId: string, newLabel: string): Promise<string> {
  const id = parseId(modelId);
  try {
    return await db.transaction(async (tx) => {
      const [model] = await tx.select().from(models).where(eq(models.id, id)).for("no key update");
      if (!model) throw new NotFound();
      if (!canManage(actor, model.ownerId)) throw new PermissionDenied();
      const input = parseInput(z.object({ label }), { label: newLabel });
      const [latest] = await tx
        .select()
        .from(modelVersions)
        .where(eq(modelVersions.modelId, id))
        .orderBy(desc(modelVersions.createdAt))
        .limit(1)
        // Its component list must not change between reading it and copying it.
        .for("no key update");
      // Always later than the previous version, so that "newest" is never a tie.
      const createdAt = new Date(Math.max(Date.now(), latest.createdAt.getTime() + 1));
      const [{ versionId }] = await tx
        .insert(modelVersions)
        .values({
          ...cardOf(latest),
          ...detailsOf(latest),
          modelId: id,
          label: input.label,
          risk: latest.risk,
          status: "draft",
          componentHash: latest.componentHash,
          componentCount: latest.componentCount,
          componentFile: latest.componentFile,
          createdAt,
        })
        .returning({ versionId: modelVersions.id });
      await copyComponents(tx, latest.id, versionId);
      const snapshot = { componentFile: latest.componentFile };
      await record(tx, { action: "create", actorId: actor.id, modelId: id, versionId, snapshot });
      return versionId;
    });
  } catch (error) {
    if (violatedUniqueRule(error)) throw new ValidationFailed({ label: "This model already has a version with this name." });
    throw error;
  }
}

export async function saveCard(
  db: Db,
  actor: Actor,
  versionId: string,
  input: CardEdit,
): Promise<void> {
  const id = parseId(versionId);
  const edit = parseInput(cardEdit, input);
  await db.transaction(async (tx) => {
    const current = await getVersion(tx, id);
    if (!canManage(actor, current.model.ownerId)) throw new PermissionDenied();
    if (current.status !== "draft") throw new InvalidTransition("Only drafts can be edited.");
    // The conditions are checked again here, because someone else may have been faster.
    const saved = await tx
      .update(modelVersions)
      .set({ ...edit.card, ...edit.details, risk: edit.risk, revision: edit.expectedRevision + 1 })
      .where(
        and(
          eq(modelVersions.id, id),
          eq(modelVersions.revision, edit.expectedRevision),
          eq(modelVersions.status, "draft"),
        ),
      )
      .returning({ id: modelVersions.id });
    if (saved.length === 0) {
      throw new StaleEdit(
        "This card has changed since you opened it. Your text is still here: copy it, then reload the page.",
      );
    }
    await record(tx, { action: "edit", actorId: actor.id, modelId: current.model.id, versionId: id });
  });
}

const owners = alias(users, "owners");
const approvers = alias(users, "approvers");

const selectVersions = (db: DbOrTx) =>
  db
    .select({ version: modelVersions, model: models, ownerName: owners.name, approverName: approvers.name })
    .from(modelVersions)
    .innerJoin(models, eq(models.id, modelVersions.modelId))
    .innerJoin(owners, eq(owners.id, models.ownerId))
    .leftJoin(approvers, eq(approvers.id, modelVersions.approverId));

type VersionRow = Awaited<ReturnType<typeof selectVersions>>[number];

const toDetail = ({ version, model, ownerName, approverName }: VersionRow): VersionDetail => ({
  id: version.id,
  label: version.label,
  risk: version.risk,
  status: version.status,
  revision: version.revision,
  card: cardOf(version),
  details: detailsOf(version),
  submitterId: version.submitterId,
  approverId: version.approverId,
  approverName,
  approvedAt: version.approvedAt,
  expiresOn: version.expiresOn,
  conditions: version.conditions,
  components:
    version.componentHash === null ? null : { hash: version.componentHash, count: version.componentCount ?? 0 },
  componentFile: version.componentFile,
  checkedAt: version.vulnerabilitiesCheckedAt,
  createdAt: version.createdAt,
  model: { ...model, ownerName },
});

export async function getVersion(db: DbOrTx, versionId: string): Promise<VersionDetail> {
  const [row] = await selectVersions(db).where(eq(modelVersions.id, parseId(versionId)));
  if (!row) throw new NotFound();
  return toDetail(row);
}

/** All versions in parts, ordered by id. Continue after the last id of the part before. */
export async function listVersions(db: DbOrTx, afterId: string | null, limit: number): Promise<VersionDetail[]> {
  const rows = await selectVersions(db)
    .where(afterId ? gt(modelVersions.id, afterId) : undefined)
    .orderBy(asc(modelVersions.id))
    .limit(limit);
  return rows.map(toDetail);
}

/** What the approval rules need to know. Editors are everyone who ever worked on this version. */
export async function factsOf(db: DbOrTx, versionId: string): Promise<VersionFacts> {
  const { id, status, submitterId, model } = await getVersion(db, versionId);
  const editors = await db
    .selectDistinct({ id: historyEntries.actorId })
    .from(historyEntries)
    .where(and(eq(historyEntries.versionId, id), inArray(historyEntries.action, [...WORK_ACTIONS])));
  const editorIds = new Set(editors.flatMap((editor) => editor.id ?? []));
  return { status, ownerId: model.ownerId, submitterId, editorIds };
}
