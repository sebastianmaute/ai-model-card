import { and, eq, inArray } from "drizzle-orm";
import type { DbOrTx } from "@/db/client";
import { findingEvents, findings } from "@/db/schema";
import { canonicalJson, sha256, type EntryContent } from "@/domain/chain";
import type { FindingEvent } from "@/domain/vulnerabilities/finding";
import { fieldsOf, listOf, textOf, textOrNull, type Fields } from "@/lib/json-fields";
import { nameOf, storedStateOf } from "./finding-rows";

const EVENT_ACTIONS: readonly string[] = ["answer_findings", "confirm_answers", "refuse_answers"];

/** What the history of a version contains about findings. */
type Recorded = Readonly<{
  /** Hashes. */
  events: readonly string[];
  added: readonly string[];
  /** What findings are about, by their IDs. Findings that were never serious or answered are missing. */
  names: ReadonlyMap<string, string>;
  /** Which finding stands for a joined one. */
  joinedInto: ReadonlyMap<string, string>;
  countFrom: ReadonlyMap<string, string | null>;
}>;
export type RecordedFindings = ReadonlyMap<string, Recorded>;

const NOTHING: Recorded = { events: [], added: [], names: new Map(), joinedInto: new Map(), countFrom: new Map() };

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

/** The first name stays. If a later entry says something else, someone changed the finding in between. */
const withNames = (names: Recorded["names"], more: readonly (readonly [string, string])[]): Recorded["names"] =>
  new Map([...more.toReversed(), ...names]);

/** A new name only counts for a finding that had the right one before. */
function withNewName(names: Recorded["names"], change: Fields): Recorded["names"] {
  const id = textOf(change.findingId);
  const from = textOf(change.from);
  return (names.get(id) ?? from) === from ? new Map([...names, [id, textOf(change.to)]]) : names;
}

function withJoined(before: Recorded, change: Fields): Recorded {
  const id = textOf(change.findingId);
  const others = listOf(change.others).map(textOf);
  // Also those that were joined into one of the others before.
  const moved = [...before.joinedInto].filter(([, into]) => others.includes(into)).map(([other]) => other);
  return {
    ...before,
    names: withNames(before.names, [[id, textOf(change.about)]]),
    joinedInto: new Map([...before.joinedInto, ...[...others, ...moved].map((other) => [other, id] as const)]),
    countFrom: new Map([...before.countFrom, [id, textOrNull(change.answersCountFrom)]]),
  };
}

function withCheck(before: Recorded, content: Fields): Recorded {
  const joined = listOf(content.joined).map(fieldsOf).reduce(withJoined, before);
  const names = listOf(content.renamed).map(fieldsOf).reduce(withNewName, joined.names);
  const serious = listOf(content.serious).map(fieldsOf);
  return {
    ...joined,
    names: withNames(
      names,
      serious.map((finding) => [textOf(finding.findingId), `${textOf(finding.vulnerabilityId)} in ${textOf(finding.component)}`]),
    ),
  };
}

/** Adds what one more history entry says. */
export function withEntry(before: Recorded = NOTHING, { action, actorId, snapshot }: EntryContent): Recorded {
  const content = fieldsOf(snapshot);
  if (action === "check_vulnerabilities") return withCheck(before, content);
  if (EVENT_ACTIONS.includes(action)) {
    const events = listOf(content.events).map(fieldsOf);
    return {
      ...before,
      events: [...before.events, ...events.map(eventHash)],
      names: withNames(before.names, events.map(({ findingId, about }) => [textOf(findingId), textOf(about)])),
    };
  }
  if (action !== "add_finding") return before;
  const hashes = listOf(content.added).map((finding) => hashOf({ ...fieldsOf(finding), reporterId: actorId }, ADDED_FIELDS));
  return { ...before, added: [...before.added, ...hashes] };
}

type Compared = Pick<
  typeof findings.$inferSelect,
  "id" | "kind" | "title" | "vulnerabilityId" | "componentName" | "componentVersion" | "mergedInto" | "answersCountFrom"
>;

const hasRecordedName = (row: Compared, { names }: Recorded): boolean => (names.get(row.id) ?? nameOf(row)) === nameOf(row);

/** Findings added by hand are never joined. They are compared as a whole. */
const isJoinedAsRecorded = (row: Compared, { joinedInto, countFrom }: Recorded): boolean =>
  row.kind === "manual" ||
  ((joinedInto.get(row.id) ?? null) === row.mergedInto &&
    (countFrom.get(row.id) ?? null) === (row.answersCountFrom?.toISOString() ?? null));

const isSameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && canonicalJson(a.toSorted()) === canonicalJson(b.toSorted());

type Row = Compared & Pick<typeof findings.$inferSelect, "severity" | "isExploited" | "isMalicious" | "isReported" | "status" | "hasChanged">;
type EventRow = Readonly<{ mergedInto: string | null; event: FindingEvent }>;
type Stored = Readonly<{ rows: readonly Row[]; manual: readonly (typeof findings.$inferSelect)[]; events: readonly EventRow[] }>;

function hasRightStatus(row: Row, eventsFor: ReadonlyMap<string, readonly EventRow[]>): boolean {
  // A finding that became part of another one has no status of its own.
  if (row.mergedInto !== null) return true;
  const right = storedStateOf(row, (eventsFor.get(row.id) ?? []).map(({ event }) => event));
  return right.status === row.status && right.hasChanged === row.hasChanged;
}

function differencesOf({ rows, manual, events }: Stored, expected: Recorded): string[] {
  const eventsFor = Map.groupBy(events, (row) => row.mergedInto ?? row.event.findingId);
  const answers = events.map(({ event }) => eventHash(event));
  const added = manual.map((row) => hashOf(row, ADDED_FIELDS));
  return [
    ...(isSameSet(answers, expected.events) ? [] : ["answers to findings"]),
    ...(isSameSet(added, expected.added) && manual.every(isAsAdded) ? [] : ["findings added by hand"]),
    ...(rows.every((row) => hasRecordedName(row, expected)) ? [] : ["what findings are about"]),
    ...(rows.every((row) => isJoinedAsRecorded(row, expected)) ? [] : ["joined findings"]),
    ...(rows.every((row) => hasRightStatus(row, eventsFor)) ? [] : ["status of findings"]),
  ];
}

/** Names what is different between the stored findings of these versions and the history. */
export async function findingDifferences(
  db: DbOrTx,
  versionIds: readonly string[],
  recorded: RecordedFindings,
): Promise<ReadonlyMap<string, readonly string[]>> {
  if (versionIds.length === 0) return new Map();
  const isWanted = inArray(findings.versionId, [...versionIds]);
  const { versionId, id, kind, title, vulnerabilityId, componentName, componentVersion, mergedInto, answersCountFrom } = findings;
  const { severity, isExploited, isMalicious, isReported, status, hasChanged } = findings;
  const about = { id, kind, title, vulnerabilityId, componentName, componentVersion, mergedInto, answersCountFrom };
  const rows = await db
    .select({ versionId, ...about, severity, isExploited, isMalicious, isReported, status, hasChanged })
    .from(findings)
    .where(isWanted);
  const manual = await db
    .select()
    .from(findings)
    .where(and(isWanted, eq(findings.kind, "manual")));
  const events = (
    await db
      .select({ event: findingEvents, versionId, mergedInto })
      .from(findingEvents)
      .innerJoin(findings, eq(findings.id, findingEvents.findingId))
      .where(isWanted)
  ).map(({ event, ...finding }) => ({ ...finding, event: { ...event, at: event.at.toISOString() } satisfies FindingEvent }));

  const rowsOf = Map.groupBy(rows, (row) => row.versionId);
  const manualOf = Map.groupBy(manual, (row) => row.versionId);
  const eventsOf = Map.groupBy(events, (row) => row.versionId);
  return new Map(
    versionIds.map((version) => {
      const stored = { rows: rowsOf.get(version) ?? [], manual: manualOf.get(version) ?? [], events: eventsOf.get(version) ?? [] };
      return [version, differencesOf(stored, recorded.get(version) ?? NOTHING)];
    }),
  );
}
