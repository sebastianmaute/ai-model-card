import { and, desc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { users } from "@/db/auth-schema";
import type { Db, DbOrTx } from "@/db/client";
import { historyEntries, models, modelVersions } from "@/db/schema";
import { SECTIONS, type Card, type SectionKey } from "@/domain/card";
import { InvalidTransition, NotFound, PermissionDenied, StaleEdit, ValidationFailed } from "@/domain/errors";
import {
  ORIGINS,
  RISKS,
  canManage,
  type Actor,
  type Origin,
  type Risk,
  type StoredStatus,
  type VersionFacts,
} from "@/domain/lifecycle";
import { record } from "./history";
import { parseId, parseInput, text, violatedUniqueRule } from "./input";

const MAX_NAME_LENGTH = 200;
const MAX_LABEL_LENGTH = 50;
const MAX_SECTION_LENGTH = 100_000;

const label = text(MAX_LABEL_LENGTH).trim().min(1, "Enter a version.");
const risk = z.enum(RISKS, "Choose a risk level.");

const newModel = z
  .object({
    name: text(MAX_NAME_LENGTH).trim().min(1, "Enter a name."),
    origin: z.enum(ORIGINS, "Choose an origin."),
    provider: text(MAX_NAME_LENGTH).trim().nullable(),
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
const cardEdit = z.object({ card, risk, expectedRevision: z.int() });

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
  submitterId: string | null;
  approverId: string | null;
  approverName: string | null;
  approvedAt: Date | null;
  expiresOn: string | null;
  conditions: string | null;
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
      await record(tx, { action: "create", actorId: actor.id, modelId, versionId });
      return { modelId, versionId };
    });
  } catch (error) {
    if (violatedUniqueRule(error)) throw new ValidationFailed({ name: "A model with this name already exists." });
    throw error;
  }
}

/** Starts a draft from the card and risk of the model's newest version. */
export async function createVersion(db: Db, actor: Actor, modelId: string, newLabel: string): Promise<string> {
  const id = parseId(modelId);
  try {
    return await db.transaction(async (tx) => {
      const [model] = await tx.select().from(models).where(eq(models.id, id)).for("update");
      if (!model) throw new NotFound();
      if (!canManage(actor, model.ownerId)) throw new PermissionDenied();
      const input = parseInput(z.object({ label }), { label: newLabel });
      const [latest] = await tx
        .select()
        .from(modelVersions)
        .where(eq(modelVersions.modelId, id))
        .orderBy(desc(modelVersions.createdAt))
        .limit(1);
      // Always later than the previous version, so that "newest" is never a tie.
      const createdAt = new Date(Math.max(Date.now(), latest.createdAt.getTime() + 1));
      const [{ versionId }] = await tx
        .insert(modelVersions)
        .values({ ...cardOf(latest), modelId: id, label: input.label, risk: latest.risk, status: "draft", createdAt })
        .returning({ versionId: modelVersions.id });
      await record(tx, { action: "create", actorId: actor.id, modelId: id, versionId });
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
  input: Readonly<{ card: Card; risk: Risk; expectedRevision: number }>,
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
      .set({ ...edit.card, risk: edit.risk, revision: edit.expectedRevision + 1 })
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

export async function getVersion(db: DbOrTx, versionId: string): Promise<VersionDetail> {
  const owners = alias(users, "owners");
  const approvers = alias(users, "approvers");
  const [row] = await db
    .select({ version: modelVersions, model: models, ownerName: owners.name, approverName: approvers.name })
    .from(modelVersions)
    .innerJoin(models, eq(models.id, modelVersions.modelId))
    .innerJoin(owners, eq(owners.id, models.ownerId))
    .leftJoin(approvers, eq(approvers.id, modelVersions.approverId))
    .where(eq(modelVersions.id, parseId(versionId)));
  if (!row) throw new NotFound();
  const { version, model } = row;
  return {
    id: version.id,
    label: version.label,
    risk: version.risk,
    status: version.status,
    revision: version.revision,
    card: cardOf(version),
    submitterId: version.submitterId,
    approverId: version.approverId,
    approverName: row.approverName,
    approvedAt: version.approvedAt,
    expiresOn: version.expiresOn,
    conditions: version.conditions,
    createdAt: version.createdAt,
    model: { ...model, ownerName: row.ownerName },
  };
}

/** What the approval rules need to know. Editors are everyone who ever created or edited this version. */
export async function factsOf(db: DbOrTx, versionId: string): Promise<VersionFacts> {
  const { id, status, submitterId, model } = await getVersion(db, versionId);
  const editors = await db
    .selectDistinct({ id: historyEntries.actorId })
    .from(historyEntries)
    .where(and(eq(historyEntries.versionId, id), inArray(historyEntries.action, ["create", "edit"])));
  const editorIds = new Set(editors.flatMap((editor) => editor.id ?? []));
  return { status, ownerId: model.ownerId, submitterId, editorIds };
}
