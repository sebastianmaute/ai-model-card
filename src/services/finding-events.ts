import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import type { Db, Tx } from "@/db/client";
import { findingEvents, findings, modelVersions, type AddedFinding, type HistoryAction } from "@/db/schema";
import { InvalidTransition, PermissionDenied } from "@/domain/errors";
import type { Actor, VersionFacts } from "@/domain/lifecycle";
import { isOpenForAnswers, type FindingEvent } from "@/domain/vulnerabilities/finding";
import { storedStateOf, type FindingWithEvents, type StoredFinding } from "./finding-rows";
import { record, type NewHistoryEntry } from "./history";
import { parseId } from "./input";
import { factsOf, getVersion, type VersionDetail } from "./registry";

/** The version that findings are changed for. */
type Target = Readonly<{ versionId: string; modelId: string }>;

const nameOf = (row: StoredFinding): string =>
  row.componentName === null ? row.title : `${row.vulnerabilityId} in ${row.componentName} ${row.componentVersion}`;

/**
 * Locks the version, so that a check and other answers wait until this is saved.
 * `change` returns its history entries, because writing them must come last.
 */
export async function changeFindings(
  db: Db,
  actor: Actor,
  versionId: string,
  isAllowed: (actor: Actor, facts: VersionFacts) => boolean,
  change: (tx: Tx, target: Target, version: VersionDetail) => Promise<readonly NewHistoryEntry[]>,
): Promise<void> {
  const id = parseId(versionId);
  await db.transaction(async (tx) => {
    await tx.select({ id: modelVersions.id }).from(modelVersions).where(eq(modelVersions.id, id)).for("no key update");
    const version = await getVersion(tx, id);
    const facts = await factsOf(tx, id);
    if (!isOpenForAnswers(facts.status)) throw new InvalidTransition();
    if (!isAllowed(actor, facts)) throw new PermissionDenied();
    const entries = await change(tx, { versionId: id, modelId: version.model.id }, version);
    for (const entry of entries) await record(tx, entry);
  });
}

export type NewEvent = Readonly<{ finding: FindingWithEvents }> & Pick<FindingEvent, "kind" | "answer" | "reason">;

/** Later than everything that already counts, so that the order is never a tie. */
function timeAfter({ row, events }: FindingWithEvents, now: Date): Date {
  const earlier = [row.answersCountFrom?.getTime() ?? 0, ...events.map(({ at }) => Date.parse(at))];
  return new Date(Math.max(now.getTime(), ...earlier.map((time) => time + 1)));
}

/** Saves one event for each of several findings. Returns one history entry for all of them, for the caller to write. */
export async function addEvents(
  tx: Tx,
  target: Target,
  action: HistoryAction,
  actor: Actor,
  chosen: readonly NewEvent[],
  reason: string | null,
): Promise<NewHistoryEntry> {
  const now = new Date();
  const added = chosen.map(({ finding, ...content }) => {
    const { id: findingId, severity, isExploited, isMalicious } = finding.row;
    const at = timeAfter(finding, now);
    const event = { id: randomUUID(), findingId, ...content, actorId: actor.id, severity, isExploited, isMalicious };
    return { finding, row: { ...event, at }, event: { ...event, at: at.toISOString() } };
  });
  await tx.insert(findingEvents).values(added.map(({ row }) => row));
  const byState = Map.groupBy(added, ({ finding, event }) => {
    const { status, hasChanged } = storedStateOf(finding.row, [...finding.events, event]);
    return `${status} ${hasChanged}`;
  });
  for (const group of byState.values()) {
    const [{ finding, event }] = group;
    await tx
      .update(findings)
      .set(storedStateOf(finding.row, [...finding.events, event]))
      .where(inArray(findings.id, group.map(({ event: { findingId } }) => findingId)));
  }
  const events = added.map(({ finding, event }) => ({ ...event, about: nameOf(finding.row) }));
  return { action, actorId: actor.id, ...target, reason, snapshot: { events } };
}

/** Saves findings that a person describes. Returns the history entry, for the caller to write. */
export async function insertManual(
  tx: Tx,
  target: Target,
  actor: Actor,
  problems: readonly Omit<AddedFinding, "id">[],
): Promise<NewHistoryEntry> {
  const firstSeenAt = new Date();
  const added = problems.map(({ title, description, severity, url }) => ({
    id: randomUUID(),
    title,
    description,
    severity,
    url,
  }));
  await tx.insert(findings).values(
    added.map((problem) => ({
      ...problem,
      versionId: target.versionId,
      kind: "manual" as const,
      reporterId: actor.id,
      firstSeenAt,
      status: "open" as const,
    })),
  );
  return { action: "add_finding", actorId: actor.id, ...target, snapshot: { added } };
}
