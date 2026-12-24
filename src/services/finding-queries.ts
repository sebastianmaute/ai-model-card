import { and, count, inArray, sql } from "drizzle-orm";
import { users } from "@/db/auth-schema";
import type { DbOrTx } from "@/db/client";
import { findings, modelVersions, versionComponents } from "@/db/schema";
import { NotFound } from "@/domain/errors";
import {
  isSerious,
  latestAnswerOf,
  stateOf,
  type Answer,
  type EventKind,
  type FindingEvent,
  type FindingState,
} from "@/domain/vulnerabilities/finding";
import { summaryOf, tallyOf, type VulnerabilitySummary } from "@/domain/vulnerabilities/summary";
import { factsFrom, isCurrent, readFindings, type StoredFinding } from "./finding-rows";
import { parseId } from "./input";

type Signed = Readonly<{ reason: string | null; actorName: string; at: string }>;

export type FindingDetail = Readonly<
  Omit<StoredFinding, "versionId" | "answersCountFrom" | "mergedInto" | "status" | "reporterId">
> &
  Readonly<{
    reporterName: string | null;
    isSerious: boolean;
    state: FindingState;
    answer: (Signed & Readonly<{ answer: Answer }>) | null;
    decision: (Signed & Readonly<{ kind: EventKind }>) | null;
  }>;

async function namesOf(db: DbOrTx, userIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
  if (userIds.length === 0) return new Map();
  const rows = await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, [...userIds]));
  return new Map(rows.map(({ id, name }) => [id, name]));
}

const compareText = (a: string | null, b: string | null): number => {
  const [first, second] = [a ?? "", b ?? ""];
  return first === second ? 0 : first < second ? -1 : 1;
};

/** All findings that count for a version, ordered by component and vulnerability. */
export async function listFindings(db: DbOrTx, versionId: string): Promise<FindingDetail[]> {
  const list = (await readFindings(db, parseId(versionId), true)).map(({ row, events }) => {
    const facts = factsFrom(row);
    return { row, state: stateOf(facts, events), ...latestAnswerOf(facts, events) };
  });
  const people = list.flatMap(({ row, answer, decision }) =>
    [row.reporterId, answer?.actorId, decision?.actorId].flatMap((id) => id ?? []),
  );
  const names = await namesOf(db, [...new Set(people)]);
  const signed = ({ reason, actorId, at }: FindingEvent): Signed => ({ reason, at, actorName: names.get(actorId) ?? "" });
  return list
    .map(({ row, state, answer, decision }) => ({
      id: row.id,
      kind: row.kind,
      componentKey: row.componentKey,
      componentName: row.componentName,
      componentVersion: row.componentVersion,
      vulnerabilityId: row.vulnerabilityId,
      aliases: row.aliases,
      title: row.title,
      description: row.description,
      severity: row.severity,
      isExploited: row.isExploited,
      isMalicious: row.isMalicious,
      isReported: row.isReported,
      fixedIn: row.fixedIn,
      url: row.url,
      source: row.source,
      firstSeenAt: row.firstSeenAt,
      reporterName: row.reporterId ? (names.get(row.reporterId) ?? "") : null,
      isSerious: isSerious(row),
      state,
      answer: answer?.answer ? { ...signed(answer), answer: answer.answer } : null,
      decision: decision ? { ...signed(decision), kind: decision.kind } : null,
    }))
    .toSorted(
      (a, b) => compareText(a.componentName, b.componentName) || compareText(a.vulnerabilityId, b.vulnerabilityId),
    );
}

/** The same rule as `isSerious`, in SQL, to count many findings without reading them. */
const isSeriousInSql = sql<boolean>`(${findings.isExploited} OR ${findings.isMalicious} OR ${findings.severity} NOT IN ('medium', 'low'))`;

export type SummaryOptions = Readonly<{ isSwitchedOn: boolean; now: Date }>;

/** Uses the same number of queries for any number of versions. */
export async function summariesFor(
  db: DbOrTx,
  versionIds: readonly string[],
  { isSwitchedOn, now }: SummaryOptions,
): Promise<ReadonlyMap<string, VulnerabilitySummary>> {
  if (versionIds.length === 0) return new Map();
  const ids = [...versionIds];
  const versions = await db
    .select({ id: modelVersions.id, status: modelVersions.status, checkedAt: modelVersions.vulnerabilitiesCheckedAt })
    .from(modelVersions)
    .where(inArray(modelVersions.id, ids));
  const components = await db
    .select({
      versionId: versionComponents.versionId,
      count: count(),
      skipped: count(versionComponents.skipReason),
      unchecked: sql<number>`count(*) FILTER (WHERE ${versionComponents.checkedAt} IS NULL AND ${versionComponents.skipReason} IS NULL)`.mapWith(Number),
    })
    .from(versionComponents)
    .where(inArray(versionComponents.versionId, ids))
    .groupBy(versionComponents.versionId);
  const groups = await db
    .select({ versionId: findings.versionId, status: findings.status, isSerious: isSeriousInSql, count: count() })
    .from(findings)
    .where(and(inArray(findings.versionId, ids), isCurrent(db)))
    .groupBy(findings.versionId, findings.status, isSeriousInSql);
  const componentsOf = new Map(components.map((row) => [row.versionId, row]));
  const groupsOf = Map.groupBy(groups, ({ versionId }) => versionId);
  return new Map(
    versions.map(({ id, status, checkedAt }) => [
      id,
      summaryOf({
        status,
        isSwitchedOn,
        components: componentsOf.get(id) ?? { count: 0, skipped: 0, unchecked: 0 },
        checkedAt,
        findings: tallyOf(groupsOf.get(id) ?? []),
        now,
      }),
    ]),
  );
}

export async function summaryFor(
  db: DbOrTx,
  versionId: string,
  options: SummaryOptions,
): Promise<VulnerabilitySummary> {
  const summary = (await summariesFor(db, [parseId(versionId)], options)).get(versionId);
  if (!summary) throw new NotFound();
  return summary;
}
