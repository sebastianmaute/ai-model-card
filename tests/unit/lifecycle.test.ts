import { expect, test } from "vitest";
import { InvalidTransition, PermissionDenied } from "@/domain/errors";
import {
  ACTIONS,
  STORED_STATUSES,
  can,
  canManage,
  check,
  effectiveStatus,
  type StoredStatus,
  type VersionFacts,
} from "@/domain/lifecycle";

const owner = { id: "o", role: "model_owner" } as const;
const approver = { id: "a", role: "approver" } as const;
const admin = { id: "x", role: "admin" } as const;
const viewer = { id: "v", role: "viewer" } as const;
const facts = (status: StoredStatus, over: Partial<VersionFacts> = {}): VersionFacts => ({
  status,
  ownerId: "o",
  submitterId: "o",
  editorIds: new Set(["o"]),
  ...over,
});

const allowed = [
  ["draft", "submit", owner, "in_review"],
  ["draft", "submit", admin, "in_review"],
  ["in_review", "withdraw", owner, "draft"],
  ["in_review", "withdraw", admin, "draft"],
  ["in_review", "approve", approver, "approved"],
  ["in_review", "reject", approver, "rejected"],
  ["rejected", "reopen", owner, "draft"],
  ["rejected", "reopen", admin, "draft"],
  ["approved", "retire", owner, "retired"],
  ["approved", "retire", approver, "retired"],
  ["approved", "retire", admin, "retired"],
] as const;

test.each(allowed)("%s + %s", (from, action, actor, to) =>
  expect(check(action, actor, facts(from))).toBe(to),
);

test("every other status and action pair is invalid", () => {
  const ok = new Set<string>(allowed.map(([s, a]) => `${s}:${a}`));
  for (const s of STORED_STATUSES)
    for (const a of ACTIONS)
      if (!ok.has(`${s}:${a}`)) expect(() => check(a, admin, facts(s))).toThrow(InvalidTransition);
});

test.each([
  ["owner", owner, {}],
  ["admin", admin, {}],
  ["viewer", viewer, {}],
  ["approver who owns the model", approver, { ownerId: "a" }],
  ["approver who submitted", approver, { submitterId: "a" }],
  ["approver who edited", approver, { editorIds: new Set(["o", "a"]) }],
])("%s cannot decide", (_name, actor, over) => {
  for (const a of ["approve", "reject"] as const)
    expect(() => check(a, actor, facts("in_review", over))).toThrow(PermissionDenied);
});

test("a model owner cannot submit another owner's model", () => {
  const stranger = { id: "s", role: "model_owner" } as const;
  expect(() => check("submit", stranger, facts("draft"))).toThrow(PermissionDenied);
});

test("a viewer cannot retire", () =>
  expect(() => check("retire", viewer, facts("approved"))).toThrow(PermissionDenied));

test("can answers without throwing", () => {
  expect(can("approve", approver, facts("in_review"))).toBe(true);
  expect(can("approve", owner, facts("in_review"))).toBe(false);
  expect(can("approve", approver, facts("draft"))).toBe(false);
});

test("only admins and the owning model owner manage a model", () => {
  expect(canManage(admin, "o")).toBe(true);
  expect(canManage(owner, "o")).toBe(true);
  expect(canManage(owner, "other")).toBe(false);
  expect(canManage({ id: "o", role: "viewer" }, "o")).toBe(false);
});

test("approval is valid through its expiry date", () => {
  expect(effectiveStatus("approved", "2027-06-01", "2027-06-01")).toBe("approved");
  expect(effectiveStatus("approved", "2027-06-01", "2027-06-02")).toBe("expired");
  expect(effectiveStatus("retired", "2027-06-01", "2027-06-02")).toBe("retired");
});
