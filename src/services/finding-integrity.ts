import { eq, inArray } from "drizzle-orm";
import type { DbOrTx } from "@/db/client";
import { findingEvents, findings } from "@/db/schema";
import { canonicalJson, sha256, type EntryContent } from "@/domain/chain";
import { stateOf, type FindingEvent } from "@/domain/vulnerabilities/finding";
import { fieldsOf, listOf } from "@/lib/json-fields";
import { factsFrom } from "./finding-rows";

const EVENT_ACTIONS: readonly string[] = ["answer_findings", "confirm_answers", "refuse_answers"];

/** For each version, the hashes of all answers and decisions that its history contains. */
export type RecordedEvents = ReadonlyMap<string, readonly string[]>;

function eventHash(event: Readonly<Record<string, unknown>>): string {
  const { id, findingId, kind, answer, reason, actorId, at, severity, isExploited } = event;
  const fields = { id, findingId, kind, answer, reason, actorId, at, severity, isExploited };
  // Something missing from a damaged entry must count as a difference, not as an error.
  return sha256(canonicalJson(Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value ?? null]))));
}

export function eventHashesOf({ action, snapshot }: EntryContent): string[] {
  if (!EVENT_ACTIONS.includes(action)) return [];
  return listOf(fieldsOf(snapshot).events).map((event) => eventHash(fieldsOf(event)));
}

const isSameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && canonicalJson(a.toSorted()) === canonicalJson(b.toSorted());

/** Names what is different between the stored findings of these versions and the history. */
export async function findingDifferences(
  db: DbOrTx,
  versionIds: readonly string[],
  recorded: RecordedEvents,
): Promise<ReadonlyMap<string, readonly string[]>> {
  if (versionIds.length === 0) return new Map();
  const { versionId, id, severity, isExploited, isMalicious, isReported, answersCountFrom, mergedInto, status } = findings;
  const rows = await db
    .select({ versionId, id, severity, isExploited, isMalicious, isReported, answersCountFrom, mergedInto, status })
    .from(findings)
    .where(inArray(findings.versionId, [...versionIds]));
  const events = (
    await db
      .select({ event: findingEvents, versionId: findings.versionId, mergedInto: findings.mergedInto })
      .from(findingEvents)
      .innerJoin(findings, eq(findings.id, findingEvents.findingId))
      .where(inArray(findings.versionId, [...versionIds]))
  ).map(({ event, ...finding }) => ({ ...finding, event: { ...event, at: event.at.toISOString() } satisfies FindingEvent }));

  const rowsOf = Map.groupBy(rows, (row) => row.versionId);
  const eventsOf = Map.groupBy(events, (row) => row.versionId);
  const eventsFor = Map.groupBy(events, (row) => row.mergedInto ?? row.event.findingId);
  return new Map(
    versionIds.map((version) => {
      const stored = (eventsOf.get(version) ?? []).map(({ event }) => eventHash(event));
      const isStatusRight = (rowsOf.get(version) ?? []).every((row) => {
        // A finding that became part of another one has no status of its own.
        if (row.mergedInto !== null) return true;
        return stateOf(factsFrom(row), (eventsFor.get(row.id) ?? []).map(({ event }) => event)).status === row.status;
      });
      return [
        version,
        [
          ...(isSameSet(stored, recorded.get(version) ?? []) ? [] : ["answers to findings"]),
          ...(isStatusRight ? [] : ["status of findings"]),
        ],
      ];
    }),
  );
}
