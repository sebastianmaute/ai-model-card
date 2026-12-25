import { asc, eq, getTableColumns, isNull, and, or, exists, sql, type SQL } from "drizzle-orm";
import type { DbOrTx } from "@/db/client";
import { findingEvents, findings, versionComponents } from "@/db/schema";
import { stateOf, type FindingEvent, type FindingFacts } from "@/domain/vulnerabilities/finding";

export type StoredFinding = typeof findings.$inferSelect;
/** A finding with its events, including those of findings that were joined into it. */
export type FindingWithEvents = Readonly<{ row: StoredFinding; events: readonly FindingEvent[] }>;

/** What a finding is about, as the history names it. */
export const nameOf = (row: Pick<StoredFinding, "title" | "vulnerabilityId" | "componentName" | "componentVersion">): string =>
  row.componentName === null ? row.title : `${row.vulnerabilityId} in ${row.componentName} ${row.componentVersion}`;

export const factsFrom = (row: Omit<FindingFacts, "answersCountFrom"> & { answersCountFrom: Date | null }): FindingFacts => ({
  severity: row.severity,
  isExploited: row.isExploited,
  isMalicious: row.isMalicious,
  isReported: row.isReported,
  answersCountFrom: row.answersCountFrom?.toISOString() ?? null,
});

/** The columns that repeat the result of `stateOf`. They have to be written with every event and check. */
export function storedStateOf(
  row: Parameters<typeof factsFrom>[0],
  events: readonly FindingEvent[],
): Pick<StoredFinding, "status" | "hasChanged"> {
  const { status, hasChanged } = stateOf(factsFrom(row), events);
  return { status, hasChanged };
}

/** The same rule as `isSerious`, in SQL, to count and filter without reading all findings. */
export const isSeriousInSql = sql<boolean>`(${findings.isExploited} OR ${findings.isMalicious} OR ${findings.severity} NOT IN ('medium', 'low'))`;

/** Findings of components that were removed stay stored, but do not count. */
export function isCurrent(db: DbOrTx): SQL | undefined {
  const component = db
    .select({ found: sql`1` })
    .from(versionComponents)
    .where(and(eq(versionComponents.versionId, findings.versionId), eq(versionComponents.key, findings.componentKey)));
  return and(isNull(findings.mergedInto), or(eq(findings.kind, "manual"), exists(component)));
}

async function readEvents(db: DbOrTx, versionId: string): Promise<ReadonlyMap<string, FindingEvent[]>> {
  const rows = await db
    .select({ event: getTableColumns(findingEvents), mergedInto: findings.mergedInto })
    .from(findingEvents)
    .innerJoin(findings, eq(findings.id, findingEvents.findingId))
    .where(eq(findings.versionId, versionId))
    .orderBy(asc(findingEvents.at), asc(findingEvents.id));
  return Map.groupBy(
    rows.map(({ event, mergedInto }) => ({ ...event, at: event.at.toISOString(), countsFor: mergedInto ?? event.findingId })),
    ({ countsFor }) => countsFor,
  );
}

/** Everything that stands for itself, the oldest first. Also findings of removed components, unless `onlyCurrent`. */
export async function readFindings(db: DbOrTx, versionId: string, onlyCurrent: boolean): Promise<FindingWithEvents[]> {
  const rows = await db
    .select()
    .from(findings)
    .where(and(eq(findings.versionId, versionId), onlyCurrent ? isCurrent(db) : isNull(findings.mergedInto)))
    .orderBy(asc(findings.firstSeenAt), asc(findings.id));
  const events = await readEvents(db, versionId);
  return rows.map((row) => ({ row, events: events.get(row.id) ?? [] }));
}
