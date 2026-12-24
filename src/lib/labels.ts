import type { HistoryAction } from "@/db/schema";
import type { Origin, Risk, Role, Status } from "@/domain/lifecycle";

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
  create_user: "Account created",
  update_user: "Account changed",
  reset_password: "Password set by an admin",
  change_password: "Password changed by the user",
};
