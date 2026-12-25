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
  componentKeys: ReadonlyMap<string, string | null>;
  /** Which finding a joined one became part of. That one can have been joined later too. */
  joinedInto: ReadonlyMap<string, string>;
  countFrom: ReadonlyMap<string, string | null>;
  /** Findings that entries describe in different ways, although no check renamed them. */
  contradicted: ReadonlySet<string>;
}>;
export type RecordedFindings = ReadonlyMap<string, Recorded>;

const NOTHING: Recorded = {
  events: [],
  added: [],
  names: new Map(),
  componentKeys: new Map(),
  joinedInto: new Map(),
  countFrom: new Map(),
  contradicted: new Set(),
};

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

/** The first value stays. If a later entry says something else, `contradictions` reports it. */
const withFirst = <T>(known: ReadonlyMap<string, T>, more: readonly (readonly [string, T])[]): ReadonlyMap<string, T> =>
  more.length === 0 ? known : new Map([...more.toReversed(), ...known]);

/** Findings of which these values differ from what is known. Someone changed them in between, even if they look right now. */
const contradictions = <T>(known: ReadonlyMap<string, T>, more: readonly (readonly [string, T])[]): readonly string[] =>
  more.filter(([id, value]) => known.has(id) && known.get(id) !== value).map(([id]) => id);

const withContradicted = (known: ReadonlySet<string>, more: readonly string[]): ReadonlySet<string> =>
  more.length === 0 ? known : new Set([...known, ...more]);

const namesFrom = (changes: readonly Fields[], nameOfChange: (change: Fields) => string) =>
  changes.map((change) => [textOf(change.findingId), nameOfChange(change)] as const);
/** Entries from before keys were recorded do not have any, which says nothing about the finding. */
const keysFrom = (changes: readonly Fields[]) =>
  changes.filter((change) => change.componentKey !== undefined).map((change) => [textOf(change.findingId), textOrNull(change.componentKey)] as const);

/** "torch 1.0" of "CVE-1 in torch 1.0" */
const componentIn = (name: string): string => name.slice(name.indexOf(" in "));

/** A new name only counts for a finding that had the right one before. A check never moves a finding to another component. */
function withNewNames(names: Recorded["names"], changes: readonly Fields[]): Pick<Recorded, "names"> & { wrong: readonly string[] } {
  if (changes.length === 0) return { names, wrong: [] };
  const next = new Map(names);
  const wrong: string[] = [];
  for (const change of changes) {
    const [id, from, to] = [change.findingId, change.from, change.to].map(textOf);
    const isRight = (next.get(id) ?? from) === from && componentIn(from) === componentIn(to);
    if (isRight) next.set(id, to);
    else {
      wrong.push(id);
      if (!next.has(id)) next.set(id, from);
    }
  }
  return { names: next, wrong };
}

/** The latest date from which answers count. It never goes back, even if the check that joined them saw an earlier one. */
const latest = (dates: readonly (string | null | undefined)[]): string | null =>
  dates.filter((date) => typeof date === "string").toSorted().at(-1) ?? null;

/** Whether everything recorded about a finding so far agrees that it belongs to the component of this join. */
function belongsTo(id: string, { about, componentKey }: Fields, { names, componentKeys }: Recorded): boolean {
  const [name, key] = [names.get(id), componentKeys.get(id)];
  const hasOtherKey = key !== undefined && componentKey !== undefined && key !== textOrNull(componentKey);
  return !hasOtherKey && (name === undefined || componentIn(name) === componentIn(textOf(about)));
}

/** Leaves out joins across components, so that they are reported. A check only makes them if someone moved a finding. */
function withJoined(before: Recorded, changes: readonly Fields[]): Recorded {
  if (changes.length === 0) return before;
  const joinedInto = new Map(before.joinedInto);
  const countFrom = new Map(before.countFrom);
  for (const change of changes) {
    const id = textOf(change.findingId);
    const others = listOf(change.others).map(textOf);
    if (![id, ...others].every((one) => belongsTo(one, change, before))) continue;
    for (const other of others) joinedInto.set(other, id);
    countFrom.set(id, latest([textOrNull(change.answersCountFrom), ...[id, ...others].map((one) => countFrom.get(one))]));
  }
  return { ...before, joinedInto, countFrom };
}

function withCheck(before: Recorded, content: Fields): Recorded {
  const [joined, renamed, serious] = [content.joined, content.renamed, content.serious].map((list) => listOf(list).map(fieldsOf));
  // The names in "joined" are from before the check renamed anything, and those in "serious" from afterwards.
  const joinedNames = namesFrom(joined, ({ about }) => textOf(about));
  const { names, wrong } = withNewNames(withFirst(before.names, joinedNames), renamed);
  const seriousNames = namesFrom(serious, (one) => `${textOf(one.vulnerabilityId)} in ${textOf(one.component)}`);
  const keys = [...keysFrom(joined), ...keysFrom(serious)];
  return {
    ...withJoined(before, joined),
    names: withFirst(names, seriousNames),
    componentKeys: withFirst(before.componentKeys, keys),
    contradicted: withContradicted(before.contradicted, [
      ...contradictions(before.names, joinedNames),
      ...wrong,
      ...contradictions(names, seriousNames),
      ...contradictions(before.componentKeys, keys),
    ]),
  };
}

/** Adds what one more history entry says. */
export function withEntry(before: Recorded = NOTHING, { action, actorId, snapshot }: EntryContent): Recorded {
  const content = fieldsOf(snapshot);
  if (action === "check_vulnerabilities") return withCheck(before, content);
  if (EVENT_ACTIONS.includes(action)) {
    const events = listOf(content.events).map(fieldsOf);
    const [names, keys] = [namesFrom(events, ({ about }) => textOf(about)), keysFrom(events)];
    return {
      ...before,
      events: [...before.events, ...events.map(eventHash)],
      names: withFirst(before.names, names),
      componentKeys: withFirst(before.componentKeys, keys),
      contradicted: withContradicted(before.contradicted, [
        ...contradictions(before.names, names),
        ...contradictions(before.componentKeys, keys),
        // Nobody can answer a finding that became part of another one, unless someone separates them first.
        ...names.map(([id]) => id).filter((id) => before.joinedInto.has(id)),
      ]),
    };
  }
  if (action !== "add_finding") return before;
  const hashes = listOf(content.added).map((finding) => hashOf({ ...fieldsOf(finding), reporterId: actorId }, ADDED_FIELDS));
  return { ...before, added: [...before.added, ...hashes] };
}

type Compared = Pick<
  typeof findings.$inferSelect,
  "id" | "kind" | "title" | "vulnerabilityId" | "componentKey" | "componentName" | "componentVersion" | "mergedInto" | "answersCountFrom"
>;

const isAboutTheSame = (row: Compared, { names, componentKeys, contradicted }: Recorded): boolean =>
  !contradicted.has(row.id) &&
  (names.get(row.id) ?? nameOf(row)) === nameOf(row) &&
  (!componentKeys.has(row.id) || componentKeys.get(row.id) === row.componentKey);

/** The finding that stands for this one. Damaged entries could form a circle. */
function standsFor(id: string, joinedInto: Recorded["joinedInto"]): string | null {
  const seen = new Set([id]);
  let last: string | null = null;
  for (let next = joinedInto.get(id); next !== undefined && !seen.has(next); next = joinedInto.get(next)) {
    seen.add(next);
    last = next;
  }
  return last;
}

/** Findings added by hand are never joined. They are compared as a whole. */
const isJoinedAsRecorded = (row: Compared, { joinedInto, countFrom }: Recorded): boolean =>
  row.kind === "manual" ||
  (standsFor(row.id, joinedInto) === row.mergedInto &&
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
    ...(rows.every((row) => isAboutTheSame(row, expected)) ? [] : ["what findings are about"]),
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
  const { versionId, id, kind, title, vulnerabilityId, mergedInto, answersCountFrom } = findings;
  const { componentKey, componentName, componentVersion } = findings;
  const { severity, isExploited, isMalicious, isReported, status, hasChanged } = findings;
  const about = { id, kind, title, vulnerabilityId, componentKey, componentName, componentVersion, mergedInto, answersCountFrom };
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
