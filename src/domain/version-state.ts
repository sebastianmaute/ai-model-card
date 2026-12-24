import { canonicalJson, sha256, type EntryContent } from "./chain";

/** The stored facts about a version that its history must confirm. Times are ISO text. */
export type VersionRecord = Readonly<{
  status: string;
  submitterId: string | null;
  approverId: string | null;
  approvedAt: string | null;
  expiresOn: string | null;
  conditions: string | null;
  snapshot: unknown;
}>;

type VersionState = Readonly<{
  status: string;
  submitter: string | null;
  /** A hash of the card. Empty while it is a draft, because drafts change freely. */
  card: string | null;
  approver: string | null;
  approvalTime: string | null;
  expiryDate: string | null;
  conditions: string | null;
}>;

const DRAFT = "draft";

const NEW_VERSION: VersionState = {
  status: DRAFT,
  submitter: null,
  card: null,
  approver: null,
  approvalTime: null,
  expiryDate: null,
  conditions: null,
};

const FIELD_NAMES: Readonly<Record<keyof VersionState, string>> = {
  status: "status",
  submitter: "submitter",
  card: "card",
  approver: "approver",
  approvalTime: "approval time",
  expiryDate: "expiry date",
  conditions: "conditions",
};

const STATUS_AFTER: ReadonlyMap<string, string> = new Map([
  ["create", DRAFT],
  ["submit", "in_review"],
  ["withdraw", DRAFT],
  ["approve", "approved"],
  ["reject", "rejected"],
  ["reopen", DRAFT],
  ["retire", "retired"],
]);

export const cardHash = (snapshot: unknown): string => sha256(canonicalJson(snapshot));

const fieldsOf = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
const textOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);

/** What the version looks like after one more history entry. Starts without a state. */
export function stateAfter(before: VersionState | undefined, entry: EntryContent): VersionState {
  const state = before ?? NEW_VERSION;
  const status = STATUS_AFTER.get(entry.action) ?? state.status;
  const moved = { ...state, status, card: status === DRAFT ? null : state.card };
  if (entry.action !== "submit" && entry.action !== "approve") return moved;

  const { approval, ...card } = fieldsOf(entry.snapshot);
  if (entry.action === "submit") return { ...moved, submitter: entry.actorId, card: cardHash(card) };
  return {
    ...moved,
    card: cardHash(card),
    approver: entry.actorId,
    approvalTime: textOrNull(fieldsOf(approval).approvedAt),
    expiryDate: textOrNull(fieldsOf(approval).expiresOn),
    conditions: entry.conditions,
  };
}

const stateOf = (record: VersionRecord): VersionState => ({
  status: record.status,
  submitter: record.submitterId,
  card: record.status === DRAFT ? null : cardHash(record.snapshot),
  approver: record.approverId,
  approvalTime: record.approvedAt,
  expiryDate: record.expiresOn,
  conditions: record.conditions,
});

/** Names what is different between the stored version and its history. */
export function differences(record: VersionRecord, expected: VersionState): string[] {
  const stored = stateOf(record);
  return (Object.keys(FIELD_NAMES) as (keyof VersionState)[])
    .filter((key) => stored[key] !== expected[key])
    .map((key) => FIELD_NAMES[key]);
}

export type { VersionState };
