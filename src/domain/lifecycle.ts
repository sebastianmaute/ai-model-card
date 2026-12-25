import { InvalidTransition, PermissionDenied } from "./errors";

export const STORED_STATUSES = ["draft", "in_review", "approved", "rejected", "retired"] as const;
export const STATUSES = [...STORED_STATUSES, "expired"] as const;
export const RISKS = ["low", "medium", "high"] as const;
export const ORIGINS = ["in_house", "third_party"] as const;
export const ROLES = ["viewer", "model_owner", "approver", "admin"] as const;
export const ACTIONS = ["submit", "withdraw", "approve", "reject", "reopen", "retire"] as const;

export type StoredStatus = (typeof STORED_STATUSES)[number];
export type Status = (typeof STATUSES)[number];
export type Risk = (typeof RISKS)[number];
export type Origin = (typeof ORIGINS)[number];
export type Role = (typeof ROLES)[number];
export type Action = (typeof ACTIONS)[number];

export type Actor = Readonly<{ id: string; role: Role }>;

export type VersionFacts = Readonly<{
  status: StoredStatus;
  ownerId: string;
  submitterId: string | null;
  editorIds: ReadonlySet<string>;
}>;

/** Whoever did one of these has worked on the version, and may not decide about it. */
export const WORK_ACTIONS = ["create", "edit", "submit", "answer_findings"] as const;

type Rule = Readonly<{
  from: StoredStatus;
  to: StoredStatus;
  isAllowed: (actor: Actor, version: VersionFacts) => boolean;
}>;

/** Admins manage every model; model owners manage their own. */
export function canManage(actor: Actor, ownerId: string): boolean {
  return actor.role === "admin" || (actor.role === "model_owner" && actor.id === ownerId);
}

/** Nobody decides on their own work: not the owner, the submitter or an editor. */
export function canDecide(actor: Actor, version: VersionFacts): boolean {
  return (
    actor.role === "approver" &&
    actor.id !== version.ownerId &&
    actor.id !== version.submitterId &&
    !version.editorIds.has(actor.id)
  );
}

const isManager: Rule["isAllowed"] = (actor, version) => canManage(actor, version.ownerId);

const RULES: Readonly<Record<Action, Rule>> = {
  submit: { from: "draft", to: "in_review", isAllowed: isManager },
  withdraw: { from: "in_review", to: "draft", isAllowed: isManager },
  approve: { from: "in_review", to: "approved", isAllowed: canDecide },
  reject: { from: "in_review", to: "rejected", isAllowed: canDecide },
  reopen: { from: "rejected", to: "draft", isAllowed: isManager },
  retire: {
    from: "approved",
    to: "retired",
    isAllowed: (actor, version) => actor.role === "approver" || isManager(actor, version),
  },
};

/** The statuses an action connects, for reading the history. It can contain other actions too. */
export function stepOf(action: string): Readonly<{ from: StoredStatus; to: StoredStatus }> | null {
  return Object.hasOwn(RULES, action) ? RULES[action as Action] : null;
}

/** Returns the status the action leads to, or throws if it is not possible. */
export function check(action: Action, actor: Actor, version: VersionFacts): StoredStatus {
  const rule = RULES[action];
  if (version.status !== rule.from) throw new InvalidTransition();
  if (!rule.isAllowed(actor, version)) throw new PermissionDenied();
  return rule.to;
}

export function can(action: Action, actor: Actor, version: VersionFacts): boolean {
  const rule = RULES[action];
  return version.status === rule.from && rule.isAllowed(actor, version);
}

/** Dates are `YYYY-MM-DD`, so comparing the strings compares the dates. */
export function effectiveStatus(status: StoredStatus, expiresOn: string | null, today: string): Status {
  return status === "approved" && expiresOn !== null && today > expiresOn ? "expired" : status;
}
