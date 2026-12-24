import { canonicalJson, sha256, type EntryContent } from "./chain";
import { STORED_STATUSES, WORK_ACTIONS, stepOf } from "./lifecycle";
import { isOpenForAnswers } from "./vulnerabilities/finding";

/** The stored facts about a version that its history must confirm. Times are ISO text. */
export type VersionRecord = Readonly<{
  status: string;
  submitterId: string | null;
  approverId: string | null;
  approverName: string | null;
  approvedAt: string | null;
  expiresOn: string | null;
  conditions: string | null;
  snapshot: unknown;
}>;

type Recorded = Readonly<{
  status: string;
  submitter: string | null;
  /** A hash of the card. Empty while it is a draft, because drafts change freely. */
  card: string | null;
  approver: string | null;
  approverName: string | null;
  approvalTime: string | null;
  expiryDate: string | null;
  conditions: string | null;
}>;

export type VersionState = Recorded &
  Readonly<{
    owner: string | null;
    /** Everyone who ever did one of `WORK_ACTIONS`. */
    workers: readonly string[];
    /** Rules that the history itself breaks. The app never writes such entries. */
    violations: readonly string[];
  }>;

const DRAFT = "draft";

const NEW_VERSION: VersionState = {
  status: DRAFT,
  submitter: null,
  card: null,
  approver: null,
  approverName: null,
  approvalTime: null,
  expiryDate: null,
  conditions: null,
  owner: null,
  workers: [],
  violations: [],
};

const FIELD_NAMES: Readonly<Record<keyof Recorded, string>> = {
  status: "status",
  submitter: "submitter",
  card: "card",
  approver: "approver",
  approverName: "approver's name",
  approvalTime: "approval time",
  expiryDate: "expiry date",
  conditions: "conditions",
};

export const cardHash = (snapshot: unknown): string => sha256(canonicalJson(snapshot));

const fieldsOf = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
const textOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);

const WORK: readonly string[] = WORK_ACTIONS;
const DECISIONS: readonly string[] = ["approve", "reject", "confirm_answers", "refuse_answers"];

/** About vulnerabilities. They do not change the version itself. */
const FINDING_ACTIONS: readonly string[] = [
  "check_vulnerabilities",
  "answer_findings",
  "confirm_answers",
  "refuse_answers",
  "add_finding",
];

const statusBefore = (action: string): string | null => (action === "edit" ? DRAFT : (stepOf(action)?.from ?? null));

function isPossibleIn(status: string, action: string): boolean {
  if (action === "create") return false;
  if (FINDING_ACTIONS.includes(action)) return STORED_STATUSES.some((known) => known === status && isOpenForAnswers(known));
  const expected = statusBefore(action);
  return expected === null || expected === status;
}

/** Splits a snapshot into the card and the approval, which only approvals have. */
function partsOf(snapshot: unknown): { card: string; owner: string | null; approval: Readonly<Record<string, unknown>> } {
  const { approval, ...card } = fieldsOf(snapshot);
  return { card: cardHash(card), owner: textOrNull(fieldsOf(card.model).ownerId), approval: fieldsOf(approval) };
}

/** The same rules as in `lifecycle.ts`, checked afterwards from the history alone. */
function violationsOf(before: VersionState | undefined, { action, actorId, snapshot }: EntryContent): string[] {
  if (!before) return action === "create" ? [] : ["it does not start with its creation"];
  const isDecision = DECISIONS.includes(action);
  const isOwnWork = actorId !== null && (actorId === before.owner || before.workers.includes(actorId));
  return [
    ...(isPossibleIn(before.status, action) ? [] : [`"${action}" was not possible in the status "${before.status}"`]),
    ...(isDecision && actorId === null ? [`"${action}" without a person`] : []),
    ...(isDecision && isOwnWork ? [`"${action}" by someone who had worked on this version`] : []),
    ...(action === "approve" && partsOf(snapshot).card !== before.card ? ["the approved card is not the submitted one"] : []),
  ];
}

function changesOf({ action, actorId, snapshot, conditions }: EntryContent): Partial<VersionState> {
  if (action !== "submit" && action !== "approve") return {};
  const { card, owner, approval } = partsOf(snapshot);
  if (action === "submit") return { card, owner, submitter: actorId };
  return {
    card,
    owner,
    approver: actorId,
    approverName: textOrNull(approval.approverName),
    approvalTime: textOrNull(approval.approvedAt),
    expiryDate: textOrNull(approval.expiresOn),
    conditions,
  };
}

/** What the version looks like after one more history entry. Starts without a state. */
export function stateAfter(before: VersionState | undefined, entry: EntryContent): VersionState {
  const state = before ?? NEW_VERSION;
  const { action, actorId } = entry;
  const status = action === "create" ? DRAFT : (stepOf(action)?.to ?? state.status);
  return {
    ...state,
    status,
    card: status === DRAFT ? null : state.card,
    workers: actorId !== null && WORK.includes(action) ? [...new Set([...state.workers, actorId])] : state.workers,
    violations: [...state.violations, ...violationsOf(before, entry)],
    ...changesOf(entry),
  };
}

const stateOf = (record: VersionRecord): Recorded => ({
  status: record.status,
  submitter: record.submitterId,
  card: record.status === DRAFT ? null : cardHash(record.snapshot),
  approver: record.approverId,
  approverName: record.approverName,
  approvalTime: record.approvedAt,
  expiryDate: record.expiresOn,
  conditions: record.conditions,
});

/** Names what is different between the stored version and its history. */
export function differences(record: VersionRecord, expected: Recorded): string[] {
  const stored = stateOf(record);
  return (Object.keys(FIELD_NAMES) as (keyof Recorded)[])
    .filter((key) => stored[key] !== expected[key])
    .map((key) => FIELD_NAMES[key]);
}
