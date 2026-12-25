import type { StoredStatus } from "../lifecycle";
import { isOpenForAnswers, type FindingStatus } from "./finding";

// Also used in the browser, so this file must not import anything that needs Node.js.

const MAX_CHECK_AGE_MS = 3 * 24 * 60 * 60 * 1000;
/** The clocks of two computers differ a little. A check further in the future has a wrong time, so nobody knows its age. */
const CLOCK_TOLERANCE_MS = 10 * 60 * 1000;

export type FindingTally = Readonly<{
  /** Serious findings without a valid answer. */
  unanswered: number;
  /** Open findings that are not serious. */
  minor: number;
  waiting: number;
  affected: number;
  /** Got worse since their answer became valid. They are also counted by their status. */
  changed: number;
  /** Answered as not affected or fixed. The source still reports them, so it cannot be named for a clean result. */
  settled: number;
}>;

export type SummaryInput = Readonly<{
  status: StoredStatus;
  isSwitchedOn: boolean;
  /** "skipped" cannot be checked; "unchecked" was added after the last check. */
  components: Readonly<{ count: number; skipped: number; unchecked: number }>;
  checkedAt: Date | null;
  findings: FindingTally;
  now: Date;
}>;

export type Coverage = "not_applicable" | "no_list" | "off" | "never" | "outdated" | "partial" | "complete";

export type VulnerabilitySummary = FindingTally &
  Readonly<{
    coverage: Coverage;
    components: number;
    notChecked: number;
    checkedAt: Date | null;
    /** Only then may anything say that there are no known or no open vulnerabilities. */
    isClean: boolean;
  }>;

type Group = Readonly<{ status: FindingStatus; isSerious: boolean; hasChanged: boolean; count: number }>;

export function tallyOf(groups: readonly Group[]): FindingTally {
  const total = (isWanted: (group: Group) => boolean): number =>
    groups.filter(isWanted).reduce((sum, { count }) => sum + count, 0);
  return {
    unanswered: total(({ status, isSerious }) => status === "open" && isSerious),
    minor: total(({ status, isSerious }) => status === "open" && !isSerious),
    waiting: total(({ status }) => status === "waiting"),
    affected: total(({ status }) => status === "affected"),
    changed: total(({ hasChanged }) => hasChanged),
    settled: total(({ status }) => status === "not_affected" || status === "fixed"),
  };
}

function coverageOf({ status, isSwitchedOn, components, checkedAt, now }: SummaryInput): Coverage {
  if (!isOpenForAnswers(status)) return "not_applicable";
  if (components.count === 0) return "no_list";
  if (!isSwitchedOn) return "off";
  if (checkedAt === null) return "never";
  const age = now.getTime() - checkedAt.getTime();
  if (age > MAX_CHECK_AGE_MS || age < -CLOCK_TOLERANCE_MS) return "outdated";
  return components.skipped + components.unchecked > 0 ? "partial" : "complete";
}

/** The only place that decides whether a version has no known vulnerabilities. */
export function summaryOf(input: SummaryInput): VulnerabilitySummary {
  const coverage = coverageOf(input);
  const { unanswered, minor, waiting, affected, changed, settled } = input.findings;
  return {
    unanswered,
    minor,
    waiting,
    affected,
    changed,
    settled,
    coverage,
    components: input.components.count,
    notChecked: input.components.skipped + input.components.unchecked,
    checkedAt: input.checkedAt,
    isClean: coverage === "complete" && unanswered + minor + waiting + affected + changed === 0,
  };
}
