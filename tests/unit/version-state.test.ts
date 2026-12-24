import { expect, test } from "vitest";
import type { EntryContent } from "@/domain/chain";
import { stateAfter, type VersionState } from "@/domain/version-state";

const CARD = { purpose: "Sorts mail", model: { name: "Mail sorter", ownerId: "owner" } };
const APPROVED = { ...CARD, approval: { expiresOn: "2027-12-31", approvedAt: "2027-01-10T09:30:00.000Z", approverName: "Anton" } };

type Step = readonly [action: string, actorId: string | null, snapshot?: unknown];

const entry = ([action, actorId, snapshot = null]: Step): EntryContent => ({
  id: "id",
  action,
  actorId,
  modelId: "model",
  versionId: "version",
  subjectUserId: null,
  at: "2027-01-10T09:30:00.000Z",
  reason: null,
  conditions: null,
  snapshot,
});

function violationsAfter(...steps: Step[]): readonly string[] {
  let state: VersionState | undefined;
  for (const step of steps) state = stateAfter(state, entry(step));
  return state!.violations;
}

const CREATE: Step = ["create", "owner"];
const SUBMIT: Step = ["submit", "owner", CARD];
const APPROVE: Step = ["approve", "approver", APPROVED];

test("checks for vulnerabilities change nothing and need no person", () => {
  const found: Step = ["check_vulnerabilities", null, { serious: [] }];
  expect(violationsAfter(CREATE, found, SUBMIT, found, APPROVE, found)).toEqual([]);
});

const ANSWERED: Step = ["answer_findings", "owner", { events: [] }];

test("answers and their confirmation follow the rules", () => {
  const confirm: Step = ["confirm_answers", "approver", { events: [] }];
  expect(violationsAfter(CREATE, ANSWERED, confirm, SUBMIT, ANSWERED, ["refuse_answers", "approver"], APPROVE, ANSWERED, confirm)).toEqual([]);
});

test("the normal way breaks no rule", () => {
  expect(violationsAfter(CREATE, ["edit", "editor"], SUBMIT, ["export_evidence", "x"], APPROVE, ["retire", "owner"])).toEqual([]);
  expect(violationsAfter(CREATE, SUBMIT, ["withdraw", "owner"], ["edit", "owner"], SUBMIT, ["reject", "approver"], ["reopen", "owner"], SUBMIT, APPROVE)).toEqual([]);
});

test.each<[string, string, Step[]]>([
  ["approval by the owner", "worked on this version", [CREATE, SUBMIT, ["approve", "owner", APPROVED]]],
  ["approval by the submitter", "worked on this version", [CREATE, ["submit", "admin", CARD], ["approve", "admin", APPROVED]]],
  ["approval by an earlier editor", "worked on this version", [CREATE, ["edit", "x"], SUBMIT, ["withdraw", "owner"], SUBMIT, ["approve", "x", APPROVED]]],
  ["approval by the creator", "worked on this version", [["create", "admin"], SUBMIT, ["approve", "admin", APPROVED]]],
  ["rejection by the owner", "worked on this version", [CREATE, SUBMIT, ["reject", "owner"]]],
  ["approval by nobody", "without a person", [CREATE, SUBMIT, ["approve", null, APPROVED]]],
  ["approval of another card", "not the submitted one", [CREATE, SUBMIT, ["approve", "approver", { ...APPROVED, purpose: "Other" }]]],
  ["approval without review", "not possible", [CREATE, APPROVE]],
  ["edit after submitting", "not possible", [CREATE, SUBMIT, ["edit", "owner"]]],
  ["check of a rejected version", "not possible", [CREATE, SUBMIT, ["reject", "approver"], ["check_vulnerabilities", null]]],
  ["check of a retired version", "not possible", [CREATE, SUBMIT, APPROVE, ["retire", "owner"], ["check_vulnerabilities", null]]],
  ["approval after answering", "worked on this version", [CREATE, ["answer_findings", "x"], SUBMIT, ["approve", "x", APPROVED]]],
  ["confirmation of own answers", "worked on this version", [CREATE, ["answer_findings", "x"], ["confirm_answers", "x"]]],
  ["refusal by the owner", "worked on this version", [CREATE, SUBMIT, ["refuse_answers", "owner"]]],
  ["confirmation by nobody", "without a person", [CREATE, ANSWERED, ["confirm_answers", null]]],
  ["answer in a retired version", "not possible", [CREATE, SUBMIT, APPROVE, ["retire", "owner"], ANSWERED]],
  ["second creation", "not possible", [CREATE, CREATE]],
  ["no creation", "does not start with its creation", [SUBMIT, APPROVE]],
])("broken rule is named: %s", (_name, text, steps) => expect(violationsAfter(...steps).join()).toContain(text));
