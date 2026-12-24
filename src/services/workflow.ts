import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { users } from "@/db/auth-schema";
import type { Db, Tx } from "@/db/client";
import { historyEntries, modelVersions } from "@/db/schema";
import { SECTIONS, missingSections } from "@/domain/card";
import { InvalidTransition, NotFound, StaleEdit, ValidationFailed } from "@/domain/errors";
import { check, type Action, type Actor } from "@/domain/lifecycle";
import { cardHash } from "@/domain/version-state";
import { storedListHash } from "./component-rows";
import { record, type NewHistoryEntry } from "./history";
import { parseId, parseInput, text } from "./input";
import { factsOf, getVersion, type VersionDetail } from "./registry";
import { snapshotOf } from "./snapshot";

const MAX_NOTE_LENGTH = 5_000;

const reasonInput = z.object({ reason: text(MAX_NOTE_LENGTH).trim().min(1, "Enter a reason.") });
const approvalInput = z
  .object({
    expiresOn: z.iso.date("Enter a valid date."),
    conditions: text(MAX_NOTE_LENGTH)
      .trim()
      .nullable()
      .transform((value) => value || null),
    today: z.iso.date(),
  })
  .refine((input) => input.expiresOn > input.today, {
    path: ["expiresOn"],
    message: "Choose a date after today.",
  });

/** What an action changes besides the status, and what it adds to the history entry. */
type Outcome = Readonly<{
  changes?: Partial<Omit<typeof modelVersions.$inferInsert, "status">>;
  entry?: Pick<NewHistoryEntry, "reason" | "conditions" | "snapshot">;
}>;

/**
 * Runs one action. The version stays locked until everything is saved, so of two
 * people who act at the same time, the second sees what the first one did.
 */
async function transition(
  db: Db,
  actor: Actor,
  versionId: string,
  action: Action,
  expectedRevision: number | null,
  decide: (version: VersionDetail, tx: Tx) => Outcome | Promise<Outcome>,
): Promise<void> {
  const id = parseId(versionId);
  await db.transaction(async (tx) => {
    // Lock first, then read: anything read earlier could already be outdated.
    await tx.select({ id: modelVersions.id }).from(modelVersions).where(eq(modelVersions.id, id)).for("no key update");
    const version = await getVersion(tx, id);
    const status = check(action, actor, await factsOf(tx, id));
    if (expectedRevision !== null && expectedRevision !== version.revision) throw new StaleEdit();
    const { changes, entry } = await decide(version, tx);
    await tx
      .update(modelVersions)
      .set({ ...changes, status })
      .where(eq(modelVersions.id, id));
    await record(tx, { ...entry, action, actorId: actor.id, modelId: version.model.id, versionId: id });
  });
}

export async function submit(
  db: Db,
  actor: Actor,
  versionId: string,
  input: Readonly<{ expectedRevision: number }>,
): Promise<void> {
  await transition(db, actor, versionId, "submit", input.expectedRevision, (version) => {
    const missing = missingSections(version.card);
    if (missing.length > 0) {
      const titles = SECTIONS.filter((section) => missing.includes(section.key)).map((section) => section.title);
      throw new ValidationFailed(
        Object.fromEntries(missing.map((key) => [key, "This section is empty."])),
        `Fill in these sections first: ${titles.join(", ")}.`,
      );
    }
    return { changes: { submitterId: actor.id }, entry: { snapshot: snapshotOf(version) } };
  });
}

export async function withdraw(db: Db, actor: Actor, versionId: string): Promise<void> {
  await transition(db, actor, versionId, "withdraw", null, () => ({}));
}

export async function reopen(db: Db, actor: Actor, versionId: string): Promise<void> {
  await transition(db, actor, versionId, "reopen", null, () => ({}));
}

/** The database itself does not stop someone from changing a card after it was submitted. */
async function requireSubmittedCard(tx: Tx, version: VersionDetail): Promise<void> {
  const [submission] = await tx
    .select({ snapshot: historyEntries.snapshot })
    .from(historyEntries)
    .where(and(eq(historyEntries.versionId, version.id), eq(historyEntries.action, "submit")))
    .orderBy(desc(historyEntries.seq))
    .limit(1);
  const isSameList = (await storedListHash(tx, version.id)) === (version.components?.hash ?? null);
  if (!submission || !isSameList || cardHash(submission.snapshot) !== cardHash(snapshotOf(version))) {
    throw new InvalidTransition(
      "This card is not the one that was submitted, so it cannot be approved. Please tell an admin: the database may have been changed directly.",
    );
  }
}

async function nameOf(tx: Tx, userId: string): Promise<string> {
  const [user] = await tx.select({ name: users.name }).from(users).where(eq(users.id, userId));
  if (!user) throw new NotFound();
  return user.name;
}

export async function approve(
  db: Db,
  actor: Actor,
  versionId: string,
  input: Readonly<{ expiresOn: string; conditions: string | null; today: string; expectedRevision: number }>,
): Promise<void> {
  await transition(db, actor, versionId, "approve", input.expectedRevision, async (version, tx) => {
    const { expiresOn, conditions } = parseInput(approvalInput, input);
    await requireSubmittedCard(tx, version);
    const approvedAt = new Date();
    const approval = { expiresOn, approvedAt: approvedAt.toISOString(), approverName: await nameOf(tx, actor.id) };
    return {
      changes: { approverId: actor.id, approvedAt, expiresOn, conditions },
      entry: { conditions, snapshot: { ...snapshotOf(version), approval } },
    };
  });
}

export async function reject(
  db: Db,
  actor: Actor,
  versionId: string,
  input: Readonly<{ reason: string; expectedRevision: number }>,
): Promise<void> {
  await transition(db, actor, versionId, "reject", input.expectedRevision, () => ({
    entry: parseInput(reasonInput, input),
  }));
}

export async function retire(
  db: Db,
  actor: Actor,
  versionId: string,
  input: Readonly<{ reason: string }>,
): Promise<void> {
  await transition(db, actor, versionId, "retire", null, () => ({ entry: parseInput(reasonInput, input) }));
}
