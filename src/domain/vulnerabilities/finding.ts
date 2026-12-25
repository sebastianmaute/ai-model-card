import { canDecide, canManage, type Actor, type StoredStatus, type VersionFacts } from "../lifecycle";

// Also used in the browser, so this file must not import anything that needs Node.js.

export const SEVERITIES = ["critical", "high", "medium", "low", "unknown"] as const;
export const ANSWERS = ["affected", "not_affected", "fixed"] as const;
export const EVENT_KINDS = ["answer", "confirm", "refuse"] as const;
/** "waiting" means that an approver has to confirm the answer. */
export const FINDING_STATUSES = ["open", "waiting", ...ANSWERS, "gone"] as const;

export type Severity = (typeof SEVERITIES)[number];
export type Answer = (typeof ANSWERS)[number];
export type EventKind = (typeof EVENT_KINDS)[number];
export type FindingStatus = (typeof FINDING_STATUSES)[number];

export type FindingFacts = Readonly<{
  severity: Severity;
  isExploited: boolean;
  isMalicious: boolean;
  /** False if the source stopped reporting it. */
  isReported: boolean;
  /** Set when findings with different answers became one. Earlier events then no longer count. ISO text. */
  answersCountFrom: string | null;
}>;

export type FindingEvent = Readonly<{
  id: string;
  findingId: string;
  kind: EventKind;
  answer: Answer | null;
  reason: string | null;
  actorId: string;
  /** ISO text. */
  at: string;
  /** As they were at that moment. */
  severity: Severity;
  isExploited: boolean;
  isMalicious: boolean;
}>;

export type FindingState = Readonly<{
  status: FindingStatus;
  needsAnswer: boolean;
  /** The finding got worse since its answer was given or confirmed. */
  hasChanged: boolean;
  latestAnswerId: string | null;
}>;

/** "unknown" could be anything, so it is not below "medium". */
const RANKS: Readonly<Record<Severity, number>> = { low: 1, medium: 2, unknown: 3, high: 4, critical: 5 };

/** For sorting. Positive if the first one is worse. */
export const compareSeverity = (a: Severity, b: Severity): number => RANKS[a] - RANKS[b];

/** The worst of several. "unknown" only if nothing else is known. */
export function highestSeverity(severities: readonly Severity[]): Severity {
  const known = severities.filter((severity) => severity !== "unknown");
  return known.toSorted((a, b) => RANKS[b] - RANKS[a])[0] ?? "unknown";
}

/** Serious findings need an answer. A missing severity counts as serious. */
export const isSerious = ({ severity, isExploited, isMalicious }: Pick<FindingFacts, "severity" | "isExploited" | "isMalicious">): boolean =>
  isExploited || isMalicious || !["medium", "low"].includes(severity);

function statusOf(facts: FindingFacts, answer: Answer | null, decision: EventKind | undefined): FindingStatus {
  if (!facts.isReported) return "gone";
  if (answer === null || decision === "refuse") return "open";
  // The other two answers remove a warning, so for serious findings a second person has to agree.
  if (answer === "affected" || decision === "confirm" || !isSerious(facts)) return answer;
  return "waiting";
}

type Badness = Pick<FindingFacts, "severity" | "isExploited" | "isMalicious">;

const isWorse = (now: Badness, before: Badness): boolean =>
  RANKS[now.severity] > RANKS[before.severity] ||
  (now.isExploited && !before.isExploited) ||
  (now.isMalicious && !before.isMalicious);

/** Whether readers have to learn about the change: a finding became serious or worse, or came back. */
export function isGettingWorse(before: FindingFacts, after: FindingFacts): boolean {
  if (!isSerious(after) || !after.isReported) return false;
  return !before.isReported || !isSerious(before) || isWorse(after, before);
}

/**
 * Findings that were answered together have events at the same time, and can become one later.
 * The order must not depend on the list. The worst one comes last, because whoever answered knew it.
 */
function compareEvents(a: FindingEvent, b: FindingEvent): number {
  if (a.at !== b.at) return a.at < b.at ? -1 : 1;
  return (
    Number(a.kind !== "answer") - Number(b.kind !== "answer") ||
    RANKS[a.severity] - RANKS[b.severity] ||
    Number(a.isExploited) - Number(b.isExploited) ||
    Number(a.isMalicious) - Number(b.isMalicious) ||
    (a.id < b.id ? -1 : 1)
  );
}

/** The answer that counts now, and what an approver decided about it. */
export function latestAnswerOf(
  { answersCountFrom }: Pick<FindingFacts, "answersCountFrom">,
  events: readonly FindingEvent[],
): Readonly<{ answer: FindingEvent | null; decision: FindingEvent | null }> {
  const counting = events
    .filter(({ at }) => answersCountFrom === null || at > answersCountFrom)
    .toSorted(compareEvents);
  const answered = counting.findLastIndex(({ kind }) => kind === "answer");
  if (answered < 0) return { answer: null, decision: null };
  return { answer: counting[answered], decision: counting.slice(answered + 1).at(-1) ?? null };
}

/** What the events of a finding add up to. */
export function stateOf(facts: FindingFacts, events: readonly FindingEvent[]): FindingState {
  const { answer: latest, decision } = latestAnswerOf(facts, events);
  const status = statusOf(facts, latest?.answer ?? null, decision?.kind);
  const basis = decision ?? latest;
  const gotWorse = basis !== null && isWorse(facts, basis);
  return {
    status,
    needsAnswer: status === "open" && isSerious(facts),
    hasChanged: gotWorse && status !== "open" && status !== "gone",
    latestAnswerId: latest?.id ?? null,
  };
}

/** Names an answer together with what the reader saw of its finding, so that nobody confirms something else. */
export function answerMark(
  finding: Pick<FindingFacts, "severity" | "isExploited" | "isMalicious"> & Readonly<{ state: Pick<FindingState, "latestAnswerId"> }>,
): string | null {
  const { latestAnswerId } = finding.state;
  return latestAnswerId && [latestAnswerId, finding.severity, finding.isExploited, finding.isMalicious].join(" ");
}
export const answerIdOf = (mark: string): string => mark.split(" ")[0];

/**
 * From when on answers count after several findings turned out to be the same one.
 * If their answers differ, nobody can say which one applies, so it needs a new one.
 */
export function mergedCountFrom(
  findings: readonly Readonly<{ facts: FindingFacts; events: readonly FindingEvent[] }>[],
  now: string,
): string | null {
  const answers = findings.flatMap(({ facts, events }) => {
    const { status, latestAnswerId } = stateOf({ ...facts, isReported: true }, events);
    const answer = events.find(({ id }) => id === latestAnswerId)?.answer;
    return answer ? `${status} ${answer}` : [];
  });
  const earlier = findings.flatMap(({ facts }) => facts.answersCountFrom ?? []);
  // Answers can be newer than the check, because people work while it asks the source.
  if (new Set(answers).size > 1) {
    return [now, ...earlier, ...findings.flatMap(({ events }) => events.map(({ at }) => at))].toSorted().at(-1) ?? now;
  }
  return earlier.toSorted().at(-1) ?? null;
}

/** Expired versions count too, because they are stored as approved. */
const OPEN_FOR_ANSWERS: readonly StoredStatus[] = ["draft", "in_review", "approved"];
export const isOpenForAnswers = (status: StoredStatus): boolean => OPEN_FOR_ANSWERS.includes(status);

export const canAnswer = (actor: Actor, version: VersionFacts): boolean =>
  isOpenForAnswers(version.status) && canManage(actor, version.ownerId);

/** The same people as for approving, so nobody confirms their own work. */
export const canConfirm = (actor: Actor, version: VersionFacts): boolean =>
  isOpenForAnswers(version.status) && canDecide(actor, version);

export const canReport = (actor: Actor, version: VersionFacts): boolean =>
  isOpenForAnswers(version.status) && (actor.role === "approver" || canManage(actor, version.ownerId));
