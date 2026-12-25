import { describe, expect, test } from "vitest";
import { ROLES, STORED_STATUSES, type Actor, type StoredStatus, type VersionFacts } from "@/domain/lifecycle";
import {
  SEVERITIES,
  canAnswer,
  canConfirm,
  canReport,
  isGettingWorse,
  isSerious,
  mergedCountFrom,
  stateOf,
  type Answer,
  type FindingEvent,
  type FindingFacts,
} from "@/domain/vulnerabilities/finding";
import { findingsMark } from "@/domain/vulnerabilities/findings-mark";

const facts = (over: Partial<FindingFacts> = {}): FindingFacts => ({
  severity: "high",
  isExploited: false,
  isMalicious: false,
  isReported: true,
  answersCountFrom: null,
  ...over,
});
const medium = facts({ severity: "medium" });

/** Builds events one minute apart: "affected", "confirm", … */
function events(...kinds: (Answer | "confirm" | "refuse")[]): FindingEvent[] {
  return kinds.map((kind, index) => {
    const isDecision = kind === "confirm" || kind === "refuse";
    return {
      id: `e${index}`,
      findingId: "f",
      kind: isDecision ? kind : "answer",
      answer: isDecision ? null : kind,
      reason: null,
      actorId: "a",
      at: `2026-12-24T10:0${index}:00.000Z`,
      severity: "high",
      isExploited: false,
      isMalicious: false,
    };
  });
}
const statusOf = (f: FindingFacts, ...kinds: Parameters<typeof events>) => stateOf(f, events(...kinds)).status;

test("serious", () => {
  const serious = SEVERITIES.filter((severity) => isSerious(facts({ severity })));
  expect(serious).toEqual(["critical", "high", "unknown"]);
  expect(isSerious({ ...medium, isExploited: true })).toBe(true);
  expect(isSerious({ ...medium, isMalicious: true })).toBe(true);
});

test("answers", () => {
  expect(statusOf(facts())).toBe("open");
  expect(statusOf(facts(), "affected")).toBe("affected");
  for (const answer of ["not_affected", "fixed"] as const) {
    expect(statusOf(facts(), answer)).toBe("waiting");
    expect(statusOf(medium, answer)).toBe(answer);
  }
});

test("confirm and refuse", () => {
  expect(statusOf(facts(), "not_affected", "confirm")).toBe("not_affected");
  expect(statusOf(facts(), "fixed", "refuse")).toBe("open");
  expect(statusOf(medium, "fixed", "refuse")).toBe("open");
  expect(statusOf(facts(), "not_affected", "confirm", "fixed")).toBe("waiting");
  expect(statusOf(facts(), "not_affected", "refuse", "not_affected", "confirm")).toBe("not_affected");
  expect(statusOf(facts(), "not_affected", "confirm", "affected")).toBe("affected");
  expect(statusOf(facts(), "not_affected", "confirm", "refuse")).toBe("open");
});

test("the order of times counts, not the order of the list", () =>
  expect(stateOf(facts(), events("not_affected", "confirm").toReversed()).status).toBe("not_affected"));

test("only serious and open findings need an answer", () => {
  expect(stateOf(facts(), []).needsAnswer).toBe(true);
  expect(stateOf(facts(), events("fixed", "refuse")).needsAnswer).toBe(true);
  expect(stateOf(facts(), events("fixed")).needsAnswer).toBe(false);
  expect(stateOf(medium, []).needsAnswer).toBe(false);
  expect(stateOf(facts(), events("affected", "fixed")).latestAnswerId).toBe("e1");
});

test("an unconfirmed answer waits for confirmation if the finding becomes serious", () => {
  expect(statusOf(medium, "not_affected")).toBe("not_affected");
  expect(statusOf({ ...medium, isExploited: true }, "not_affected")).toBe("waiting");
});

test("a confirmed answer stays, but is marked if the finding got worse", () => {
  const confirmed = events("not_affected", "confirm");
  const after = (over: Partial<FindingFacts>) => stateOf(facts(over), confirmed);
  expect(after({})).toMatchObject({ status: "not_affected", hasChanged: false });
  expect(after({ severity: "critical" })).toMatchObject({ status: "not_affected", hasChanged: true });
  expect(after({ isExploited: true })).toMatchObject({ status: "not_affected", hasChanged: true });
  expect(after({ isMalicious: true })).toMatchObject({ status: "not_affected", hasChanged: true });
  expect(after({ severity: "medium" }).hasChanged).toBe(false);
  expect(after({ severity: "unknown" }).hasChanged).toBe(false);
  // Whoever confirms sees the current severity, so a change before that does not count.
  const [answer, confirm] = confirmed;
  const seen = [answer, { ...confirm, severity: "critical" as const }];
  expect(stateOf(facts({ severity: "critical" }), seen).hasChanged).toBe(false);
});

test("whoever confirms an answer can see that the finding got worse after it", () => {
  const waiting = events("not_affected");
  expect(stateOf(facts({ severity: "critical" }), waiting)).toMatchObject({ status: "waiting", hasChanged: true });
  expect(stateOf(facts(), waiting).hasChanged).toBe(false);
  expect(stateOf(facts({ severity: "critical" }), events("not_affected", "refuse")).hasChanged).toBe(false);
});

test("no longer reported", () => {
  const gone = facts({ isReported: false });
  expect(stateOf(gone, [])).toMatchObject({ status: "gone", needsAnswer: false, hasChanged: false });
  expect(statusOf(gone, "not_affected", "confirm")).toBe("gone");
  expect(statusOf(facts(), "not_affected", "confirm")).toBe("not_affected");
});

test("earlier answers do not count after findings with different answers became one", () => {
  const merged = facts({ answersCountFrom: "2026-12-24T10:01:30.000Z" });
  expect(statusOf(merged, "affected", "fixed")).toBe("open");
  expect(statusOf(merged, "affected", "fixed", "affected")).toBe("affected");
  expect(statusOf(merged, "affected", "not_affected", "confirm")).toBe("open");
});

describe("findings that turn out to be the same", () => {
  const NOW = "2026-12-24T12:00:00.000Z";
  const merge = (...answers: Parameters<typeof events>[]) =>
    mergedCountFrom(answers.map((kinds) => ({ facts: facts({ isReported: false }), events: events(...kinds) })), NOW);

  test("keep their answers if they agree, or if only one has any", () => {
    expect(merge(["not_affected", "confirm"], ["not_affected", "confirm"])).toBeNull();
    expect(merge(["not_affected", "confirm"], [])).toBeNull();
    expect(merge([], [])).toBeNull();
    expect(merge(["not_affected"], ["not_affected"])).toBeNull();
  });

  test("need a new answer if they differ", () => {
    expect(merge(["affected"], ["not_affected", "confirm"])).toBe(NOW);
    expect(merge(["not_affected"], ["fixed"])).toBe(NOW);
    expect(merge(["not_affected"], ["not_affected", "confirm"])).toBe(NOW);
    expect(merge(["not_affected", "refuse"], ["not_affected", "confirm"])).toBe(NOW);
  });

  test("do not bring back answers that no longer counted", () => {
    const earlier = "2026-12-24T11:00:00.000Z";
    const list = [
      { facts: facts({ answersCountFrom: earlier }), events: events("affected") },
      { facts: facts(), events: [] },
    ];
    expect(mergedCountFrom(list, NOW)).toBe(earlier);
  });

  test("never count from an earlier time than before, even if the clock was set back", () => {
    const later = "2099-01-01T00:00:00.000Z";
    const list = [
      { facts: facts({ answersCountFrom: later }), events: [] },
      { facts: facts(), events: events("affected") },
      { facts: facts(), events: events("fixed") },
    ];
    expect(mergedCountFrom(list, NOW)).toBe(later);
  });
});

describe("who", () => {
  const OPEN: readonly StoredStatus[] = ["draft", "in_review", "approved"];
  const version = (status: StoredStatus): VersionFacts => ({
    status,
    ownerId: "owner",
    submitterId: "submitter",
    editorIds: new Set(["editor"]),
  });
  const people = ROLES.flatMap((role) => ["owner", "submitter", "editor", "other"].map((id): Actor => ({ id, role })));

  test.each(STORED_STATUSES)("may answer, confirm and report in %s", (status) => {
    const allowed = (rule: (actor: Actor, v: VersionFacts) => boolean) =>
      people.filter((actor) => rule(actor, version(status))).map(({ id, role }) => `${role} ${id}`);
    const admins = ["admin owner", "admin submitter", "admin editor", "admin other"];
    const approvers = ["approver owner", "approver submitter", "approver editor", "approver other"];
    const isOpen = OPEN.includes(status);
    expect(allowed(canAnswer)).toEqual(isOpen ? ["model_owner owner", ...admins] : []);
    expect(allowed(canConfirm)).toEqual(isOpen ? ["approver other"] : []);
    expect(allowed(canReport)).toEqual(isOpen ? ["model_owner owner", ...approvers, ...admins] : []);
  });
});

test("a finding that turns out to be malware got worse, and the approver has to see it", () => {
  const malicious = facts({ isMalicious: true });
  expect(isGettingWorse(facts(), malicious)).toBe(true);
  expect(isGettingWorse(malicious, malicious)).toBe(false);
  const mark = (f: FindingFacts) => findingsMark([{ ...f, id: "f", state: stateOf(f, []) }]);
  expect(mark(malicious)).not.toBe(mark(facts()));
});

test("the order of the list does not matter for events at the same time", () => {
  const [first] = events("affected");
  const both = [first, { ...first, id: "e9", severity: "critical" as const }];
  const states = [both, both.toReversed()].map((list) => stateOf(facts({ severity: "critical" }), list));
  expect(states[0]).toEqual(states[1]);
  // Whoever answered saw both, so the worse one was known.
  expect(states[0]).toMatchObject({ hasChanged: false, latestAnswerId: "e9" });
});
