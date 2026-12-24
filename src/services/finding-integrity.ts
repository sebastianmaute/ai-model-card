import { and, eq, inArray } from "drizzle-orm";
import type { DbOrTx } from "@/db/client";
import { findingEvents, findings } from "@/db/schema";
import { canonicalJson, sha256, type EntryContent } from "@/domain/chain";
import type { FindingEvent } from "@/domain/vulnerabilities/finding";
import { fieldsOf, listOf, type Fields } from "@/lib/json-fields";
import { storedStateOf } from "./finding-rows";

const EVENT_ACTIONS: readonly string[] = ["answer_findings", "confirm_answers", "refuse_answers"];

/** Hashes of what the history of a version contains about findings. */
type Hashes = Readonly<{ events: readonly string[]; added: readonly string[] }>;
export type RecordedFindings = ReadonlyMap<string, Hashes>;

const NOTHING: Hashes = { events: [], added: [] };

const EVENT_FIELDS = ["id", "findingId", "kind", "answer", "reason", "actorId", "at", "severity", "isExploited"];
const ADDED_FIELDS = ["id", "title", "description", "severity", "url", "reporterId"];

/** Something missing from a damaged entry must count as a difference, not as an error. */
const hashOf = (value: Fields, names: readonly string[]): string =>
  sha256(canonicalJson(Object.fromEntries(names.map((name) => [name, value[name] ?? null]))));

/** Entries from before `isMalicious` was recorded do not have it, and the database then says false. */
const eventHash = (event: Fields): string =>
  hashOf({ ...event, isMalicious: event.isMalicious === true }, [...EVENT_FIELDS, "isMalicious"]);

/** Nobody can change a finding that was added by hand, and no check touches it. */
const isAsAdded = (row: typeof findings.$inferSelect): boolean =>
  row.isReported &&
  !row.isExploited &&
  !row.isMalicious &&
  [row.mergedInto, row.answersCountFrom, row.componentKey].every((value) => value === null);

/** Adds what one more history entry says. */
export function withEntry(before: Hashes | undefined, { action, actorId, snapshot }: EntryContent): Hashes {
  const { events, added } = before ?? NOTHING;
  const content = fieldsOf(snapshot);
  if (EVENT_ACTIONS.includes(action)) {
    return { added, events: [...events, ...listOf(content.events).map((event) => eventHash(fieldsOf(event)))] };
  }
  if (action !== "add_finding") return { events, added };
  const hashes = listOf(content.added).map((finding) => hashOf({ ...fieldsOf(finding), reporterId: actorId }, ADDED_FIELDS));
  return { events, added: [...added, ...hashes] };
}

const isSameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && canonicalJson(a.toSorted()) === canonicalJson(b.toSorted());

/** Names what is different between the stored findings of these versions and the history. */
export async function findingDifferences(
  db: DbOrTx,
  versionIds: readonly string[],
  recorded: RecordedFindings,
): Promise<ReadonlyMap<string, readonly string[]>> {
  if (versionIds.length === 0) return new Map();
  const isWanted = inArray(findings.versionId, [...versionIds]);
  const { versionId, id, severity, isExploited, isMalicious, isReported, answersCountFrom, mergedInto, status, hasChanged } = findings;
  const rows = await db
    .select({ versionId, id, severity, isExploited, isMalicious, isReported, answersCountFrom, mergedInto, status, hasChanged })
    .from(findings)
    .where(isWanted);
  const manual = await db
    .select()
    .from(findings)
    .where(and(isWanted, eq(findings.kind, "manual")));
  const events = (
    await db
      .select({ event: findingEvents, versionId: findings.versionId, mergedInto: findings.mergedInto })
      .from(findingEvents)
      .innerJoin(findings, eq(findings.id, findingEvents.findingId))
      .where(isWanted)
  ).map(({ event, ...finding }) => ({ ...finding, event: { ...event, at: event.at.toISOString() } satisfies FindingEvent }));

  const rowsOf = Map.groupBy(rows, (row) => row.versionId);
  const manualOf = Map.groupBy(manual, (row) => row.versionId);
  const eventsOf = Map.groupBy(events, (row) => row.versionId);
  const eventsFor = Map.groupBy(events, (row) => row.mergedInto ?? row.event.findingId);
  return new Map(
    versionIds.map((version) => {
      const stored = (eventsOf.get(version) ?? []).map(({ event }) => eventHash(event));
      const added = (manualOf.get(version) ?? []).map((row) => hashOf(row, ADDED_FIELDS));
      const expected = recorded.get(version) ?? NOTHING;
      const isStatusRight = (rowsOf.get(version) ?? []).every((row) => {
        // A finding that became part of another one has no status of its own.
        if (row.mergedInto !== null) return true;
        const right = storedStateOf(row, (eventsFor.get(row.id) ?? []).map(({ event }) => event));
        return right.status === row.status && right.hasChanged === row.hasChanged;
      });
      return [
        version,
        [
          ...(isSameSet(stored, expected.events) ? [] : ["answers to findings"]),
          ...(isSameSet(added, expected.added) && (manualOf.get(version) ?? []).every(isAsAdded) ? [] : ["findings added by hand"]),
          ...(isStatusRight ? [] : ["status of findings"]),
        ],
      ];
    }),
  );
}
