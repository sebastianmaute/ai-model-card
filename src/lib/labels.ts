import type { HistoryAction } from "@/db/schema";
import type { Answer, FindingStatus, Severity } from "@/domain/vulnerabilities/finding";
import type { Origin, Risk, Role, Status } from "@/domain/lifecycle";
import type { SkipReason } from "@/domain/vulnerabilities/component";

export const ROLE_LABELS: Readonly<Record<Role, string>> = {
  viewer: "Viewer",
  model_owner: "Model owner",
  approver: "Approver",
  admin: "Admin",
};

export const STATUS_LABELS: Readonly<Record<Status, string>> = {
  draft: "Draft",
  in_review: "In review",
  approved: "Approved",
  rejected: "Rejected",
  retired: "Retired",
  expired: "Expired",
};

export const RISK_LABELS: Readonly<Record<Risk, string>> = { low: "Low", medium: "Medium", high: "High" };

export const ORIGIN_LABELS: Readonly<Record<Origin, string>> = {
  in_house: "In-house",
  third_party: "Third-party",
};

export const SKIP_LABELS: Readonly<Record<SkipReason, string>> = {
  address: "no usable package address or name",
  type: "this kind of package is not covered",
  version: "no exact version",
  source_package: "source package unknown",
  release: "Linux release unknown",
  internal: "internal package",
  refused: "the source refused the question",
};

export const ANSWER_LABELS: Readonly<Record<Answer, string>> = {
  affected: "Affected",
  not_affected: "Not affected",
  fixed: "Fixed",
};

export const FINDING_STATUS_LABELS: Readonly<Record<FindingStatus, string>> = {
  ...ANSWER_LABELS,
  open: "Unanswered",
  waiting: "Waiting for confirmation",
  gone: "No longer reported",
};

export const SEVERITY_LABELS: Readonly<Record<Severity, string>> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
  unknown: "Unknown",
};

export const HISTORY_LABELS: Readonly<Record<HistoryAction, string>> = {
  create: "Created",
  edit: "Edited",
  submit: "Submitted for review",
  withdraw: "Withdrawn",
  approve: "Approved",
  reject: "Rejected",
  reopen: "Reopened",
  retire: "Retired",
  export_evidence: "Evidence package downloaded",
  check_vulnerabilities: "Check found new or changed vulnerabilities",
  answer_findings: "Findings answered",
  confirm_answers: "Answers confirmed",
  refuse_answers: "Answers refused",
  add_finding: "Finding added",
  create_user: "Account created",
  update_user: "Account changed",
  reset_password: "Password set by an admin",
  change_password: "Password changed by the user",
  change_settings: "Settings changed",
};
