import { eq, inArray } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { findings, type CheckSnapshot } from "@/db/schema";
import { canonicalJson } from "@/domain/chain";
import { isGettingWorse, isSerious, mergedCountFrom } from "@/domain/vulnerabilities/finding";
import type { Advisory } from "@/sources/source";
import { factsFrom, nameOf, readFindings, storedStateOf, type FindingWithEvents, type StoredFinding } from "./finding-rows";

/** PostgreSQL allows 65,535 values per statement. */
const ROWS_PER_INSERT = 1_000;

export type CheckedComponent = Readonly<{
  key: string;
  name: string;
  version: string;
  advisories: readonly Advisory[];
}>;

type NewFinding = Omit<StoredFinding, "id">;
type SeriousFinding = CheckSnapshot["serious"][number];
type Renamed = NonNullable<CheckSnapshot["renamed"]>[number];
type Joined = NonNullable<CheckSnapshot["joined"]>[number];
/** What the history has to say about a check. The integrity check compares the findings with it. */
export type Changes = Readonly<{ serious: readonly SeriousFinding[]; renamed: readonly Renamed[]; joined: readonly Joined[] }>;

const namesOf = ({ id, aliases }: Advisory): readonly string[] => [id, ...aliases];

const contentOf = (advisory: Advisory) => ({
  vulnerabilityId: advisory.id,
  aliases: [...advisory.aliases],
  title: advisory.summary || advisory.id,
  severity: advisory.severity,
  isExploited: advisory.isExploited,
  isMalicious: advisory.isMalicious,
  isReported: true,
  fixedIn: [...advisory.fixedIn],
  url: advisory.url,
});

/** The advisory that a stored finding is about: the one with the same ID, or else the first that shares a name. */
function advisoryFor(row: StoredFinding, advisories: readonly Advisory[]): Advisory | undefined {
  const known = [row.vulnerabilityId, ...row.aliases];
  return (
    advisories.find(({ id }) => id === row.vulnerabilityId) ??
    advisories.find((advisory) => namesOf(advisory).includes(row.vulnerabilityId ?? "")) ??
    advisories.find((advisory) => namesOf(advisory).some((name) => known.includes(name)))
  );
}

type Described = "vulnerabilityId" | "componentKey" | "componentName" | "componentVersion" | "severity" | "isExploited" | "isMalicious";

const describe = (row: Pick<StoredFinding, Described>): Omit<SeriousFinding, "findingId"> => ({
  vulnerabilityId: row.vulnerabilityId ?? "",
  component: `${row.componentName} ${row.componentVersion}`,
  componentKey: row.componentKey ?? "",
  severity: row.severity,
  isExploited: row.isExploited,
  ...(row.isMalicious && { isMalicious: true }),
});

/** Writes a finding if anything about it is different. */
async function update(tx: Tx, before: StoredFinding, after: StoredFinding): Promise<void> {
  if (canonicalJson(textual(before)) === canonicalJson(textual(after))) return;
  await tx.update(findings).set(after).where(eq(findings.id, before.id));
}
const textual = (row: StoredFinding) => ({
  ...row,
  firstSeenAt: row.firstSeenAt.toISOString(),
  answersCountFrom: row.answersCountFrom?.toISOString() ?? null,
});

/** Joins findings about the same vulnerability. The oldest one stays and gets the events of all. */
async function join(
  tx: Tx,
  group: readonly FindingWithEvents[],
  now: Date,
): Promise<FindingWithEvents & Readonly<{ joined: readonly Joined[] }>> {
  const [oldest, ...others] = group;
  if (others.length === 0) return { ...oldest, joined: [] };
  const ids = others.map(({ row }) => row.id);
  await tx.update(findings).set({ mergedInto: oldest.row.id }).where(inArray(findings.id, ids));
  // Findings that were joined into one of these before.
  await tx.update(findings).set({ mergedInto: oldest.row.id }).where(inArray(findings.mergedInto, ids));
  const countFrom = mergedCountFrom(
    group.map(({ row, events }) => ({ facts: factsFrom(row), events })),
    now.toISOString(),
  );
  await tx
    .update(findings)
    .set({ answersCountFrom: countFrom === null ? null : new Date(countFrom) })
    .where(eq(findings.id, oldest.row.id));
  return {
    row: { ...oldest.row, answersCountFrom: countFrom === null ? null : new Date(countFrom) },
    events: group.flatMap(({ events }) => events),
    joined: [{ findingId: oldest.row.id, about: nameOf(oldest.row), componentKey: oldest.row.componentKey, others: ids, answersCountFrom: countFrom }],
  };
}

/** Compares the stored findings of one component with what the source says now. */
async function syncComponent(
  tx: Tx,
  stored: readonly FindingWithEvents[],
  { advisories, ...component }: CheckedComponent,
  now: Date,
): Promise<Changes & { created: Advisory[] }> {
  const groups = Map.groupBy(stored, ({ row }) => advisoryFor(row, advisories));
  const serious: SeriousFinding[] = [];
  const renamed: Renamed[] = [];
  const joined: Joined[] = [];
  for (const { row, events } of groups.get(undefined) ?? []) {
    const gone = { ...row, isReported: false };
    await update(tx, row, { ...gone, ...storedStateOf(gone, events) });
  }
  for (const [advisory, group] of groups) {
    if (!advisory) continue;
    const { row, events, joined: added } = await join(tx, group, now);
    joined.push(...added);
    const next = { ...row, ...contentOf(advisory), componentName: component.name };
    await update(tx, row, { ...next, ...storedStateOf(next, events) });
    if (nameOf(row) !== nameOf(next)) renamed.push({ findingId: row.id, from: nameOf(row), to: nameOf(next) });
    if (isGettingWorse(factsFrom(row), factsFrom(next))) serious.push({ findingId: row.id, ...describe(next) });
  }
  return { created: advisories.filter((advisory) => !groups.has(advisory)), serious, renamed, joined };
}

async function insert(tx: Tx, rows: readonly NewFinding[]): Promise<SeriousFinding[]> {
  const serious: SeriousFinding[] = [];
  for (let start = 0; start < rows.length; start += ROWS_PER_INSERT) {
    const created = await tx.insert(findings).values(rows.slice(start, start + ROWS_PER_INSERT)).returning();
    serious.push(...created.filter(isSerious).map((row) => ({ findingId: row.id, ...describe(row) })));
  }
  return serious;
}

/** Saves what the source says about some components of a version. Serious findings are returned if they are new or got worse. */
export async function syncFindings(
  tx: Tx,
  versionId: string,
  source: string,
  components: readonly CheckedComponent[],
  now: Date,
): Promise<Changes> {
  const known = Map.groupBy(await readFindings(tx, versionId, false), ({ row }) => row.componentKey);
  const created: NewFinding[] = [];
  const serious: SeriousFinding[] = [];
  const renamed: Renamed[] = [];
  const joined: Joined[] = [];
  for (const component of components) {
    const result = await syncComponent(tx, known.get(component.key) ?? [], component, now);
    serious.push(...result.serious);
    renamed.push(...result.renamed);
    joined.push(...result.joined);
    created.push(
      ...result.created.map((advisory) => {
        const row = {
          ...contentOf(advisory),
          versionId,
          kind: "known" as const,
          componentKey: component.key,
          componentName: component.name,
          componentVersion: component.version,
          description: "",
          answersCountFrom: null,
          source,
          reporterId: null,
          firstSeenAt: now,
          mergedInto: null,
        };
        return { ...row, ...storedStateOf(row, []) };
      }),
    );
  }
  return { serious: [...serious, ...(await insert(tx, created))], renamed, joined };
}
