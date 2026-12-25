import { asc, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { findings, historyEntries } from "@/db/schema";
import { InvalidTransition, PermissionDenied, StaleEdit, ValidationFailed } from "@/domain/errors";
import type { Actor, Role } from "@/domain/lifecycle";
import { findingsMark } from "@/domain/vulnerabilities/findings-mark";
import { answerMark } from "@/domain/vulnerabilities/finding";
import { listFindings } from "@/services/finding-queries";
import { suggestionsFor, takeOver } from "@/services/finding-takeover";
import { addFinding, answerFindings, decideOnAnswers } from "@/services/findings";
import { verifyHistory } from "@/services/integrity";
import { createVersion, getVersion } from "@/services/registry";
import { approve, retire } from "@/services/workflow";
import { findingsOf, makeListed, python, setComponents, startOsv, statusesOf } from "./finding-helpers";
import { db, makeApproved, makeDraft, makeUser, ownerPool, submitDraft } from "./helpers";

const PROBLEM = {
  title: "Ignores its instructions",
  description: "Repeats secrets\nif asked twice",
  severity: "high",
  url: "https://avidml.org/1",
} as const;

const entriesOf = (versionId: string) =>
  db.select().from(historyEntries).where(eq(historyEntries.versionId, versionId)).orderBy(asc(historyEntries.seq));

async function confirmAll(actor: Actor, versionId: string, decision: "confirm" | "refuse" = "confirm"): Promise<void> {
  const answers = (await listFindings(db, versionId)).flatMap((finding) =>
    finding.state.status === "waiting" ? (answerMark(finding) ?? []) : [],
  );
  await decideOnAnswers(db, actor, versionId, { answers, decision, reason: "Checked" });
}

describe("findings by hand", () => {
  test("owner, admin and any approver may add one, others may not", async () => {
    const owner = await makeUser("model_owner");
    const versionId = await makeDraft(owner);
    for (const role of ["viewer", "model_owner"] satisfies Role[]) {
      await expect(addFinding(db, await makeUser(role), versionId, PROBLEM)).rejects.toThrow(PermissionDenied);
    }
    for (const actor of [owner, await makeUser("admin"), await makeUser("approver")]) {
      await addFinding(db, actor, versionId, { ...PROBLEM, title: `By ${actor.role}` });
    }
    const list = await listFindings(db, versionId);
    expect(list.map(({ title }) => title).toSorted()).toEqual(["By admin", "By approver", "By model_owner"]);
    expect(list[0]).toMatchObject({ kind: "manual", isSerious: true, vulnerabilityId: null, state: { status: "open" } });
    expect(list.find(({ title }) => title === "By approver")).toMatchObject({
      reporterName: "Test approver",
      description: PROBLEM.description,
      url: PROBLEM.url,
    });
    expect((await verifyHistory(db)).problems).toEqual([]);
  });

  test("the reporting approver can still confirm and approve", async () => {
    const owner = await makeUser("model_owner");
    const versionId = await makeDraft(owner);
    await submitDraft(owner, versionId);
    const approver = await makeUser("approver");
    await addFinding(db, approver, versionId, PROBLEM);
    const [{ id }] = await listFindings(db, versionId);
    await answerFindings(db, owner, versionId, { findingIds: [id], answer: "not_affected", reason: "Filter" });
    expect((await listFindings(db, versionId))[0].state.status).toBe("waiting");
    await confirmAll(approver, versionId);
    const { revision } = await getVersion(db, versionId);
    await approve(db, approver, versionId, {
      expiresOn: "2999-12-31",
      conditions: null,
      today: "2027-01-01",
      expectedRevision: revision,
      seenFindings: findingsMark(await listFindings(db, versionId)),
    });
    expect((await verifyHistory(db)).problems).toEqual([]);
    const added = (await entriesOf(versionId)).find(({ action }) => action === "add_finding");
    expect(added).toMatchObject({ actorId: approver.id, snapshot: { added: [{ id, ...PROBLEM }] } });
  });

  test("input is checked", async () => {
    const owner = await makeUser("model_owner");
    const versionId = await makeDraft(owner);
    for (const wrong of [
      { title: " " },
      { title: "x".repeat(201) },
      { description: "x".repeat(5_001) },
      { severity: "worst" as never },
      { url: "http://example.org" },
      { url: "javascript:alert(1)" },
    ]) {
      await expect(addFinding(db, owner, versionId, { ...PROBLEM, ...wrong })).rejects.toThrow(ValidationFailed);
    }
    await addFinding(db, owner, versionId, { ...PROBLEM, url: "", description: "" });
    expect(await listFindings(db, versionId)).toHaveLength(1);
  });

  test("not for retired versions", async () => {
    const { owner, versionId } = await makeApproved();
    await retire(db, owner, versionId, { reason: "Old" });
    await expect(addFinding(db, owner, versionId, PROBLEM)).rejects.toThrow(InvalidTransition);
  });

  test("a check leaves them alone", async () => {
    const { owner, versionId } = await makeListed(python("torch"));
    await addFinding(db, owner, versionId, PROBLEM);
    const before = await listFindings(db, versionId);
    await (await startOsv()).check();
    expect(await listFindings(db, versionId)).toEqual(before);
  });

  test.each([
    ["changed", "UPDATE findings SET title = 'Harmless'"],
    ["made less severe", "UPDATE findings SET severity = 'low'"],
    ["removed", "DELETE FROM findings"],
  ])("one that was %s in the database is found", async (_name, statement) => {
    const owner = await makeUser("model_owner");
    const versionId = await makeDraft(owner);
    await addFinding(db, owner, versionId, PROBLEM);
    await ownerPool.query(statement);
    expect((await verifyHistory(db)).problems).toEqual([
      `Version ${versionId} does not match its history: findings added by hand.`,
    ]);
  });
});

/** Version 1.0 with CVE-1 in "torch" and CVE-2 in "numpy", and version 2.0 made from it. */
async function twoVersions(answer: "affected" | "not_affected" | null, decision: "confirm" | "refuse" | null) {
  const { owner, versionId: first } = await makeListed(python("torch"), python("numpy"));
  const osv = await startOsv({ torch: ["CVE-1"], numpy: ["CVE-2"] });
  await osv.check();
  const [, torch] = await findingsOf(first);
  if (answer) await answerFindings(db, owner, first, { findingIds: [torch.id], answer, reason: "Because" });
  const approver = await makeUser("approver");
  if (decision) await confirmAll(approver, first, decision);
  const { model } = await getVersion(db, first);
  const second = await createVersion(db, owner, model.id, "2.0");
  await osv.check();
  return { owner, approver, first, second, osv, modelId: model.id };
}

const offered = async (versionId: string) => {
  const { answers } = await suggestionsFor(db, versionId);
  return answers.map(({ finding, answer }) => `${finding.vulnerabilityId} ${answer}`);
};

describe("answers from the version before", () => {
  test("only valid ones are offered", async () => {
    expect(await offered((await twoVersions("not_affected", "confirm")).second)).toEqual(["CVE-1 not_affected"]);
    expect(await offered((await twoVersions("affected", null)).second)).toEqual(["CVE-1 affected"]);
    expect(await offered((await twoVersions("not_affected", null)).second)).toEqual([]);
    expect(await offered((await twoVersions("not_affected", "refuse")).second)).toEqual([]);
    expect(await offered((await twoVersions(null, null)).second)).toEqual([]);
  });

  test("not for another version of the package", async () => {
    const { owner, second, osv } = await twoVersions("affected", null);
    await setComponents(owner, second, python("torch", "2.0"));
    osv.data.packages["PyPI torch 2.0"] = ["CVE-1"];
    await osv.check();
    expect(await listFindings(db, second)).toMatchObject([{ componentVersion: "2.0", state: { status: "open" } }]);
    expect(await offered(second)).toEqual([]);
  });

  test("also if the vulnerability got a CVE number since then", async () => {
    const { owner, versionId } = await makeListed(python("torch"));
    const osv = await startOsv({ torch: ["GHSA-1"] });
    await osv.check();
    const [{ id }] = await findingsOf(versionId);
    await answerFindings(db, owner, versionId, { findingIds: [id], answer: "affected", reason: "Because" });
    const { model } = await getVersion(db, versionId);
    await submitDraft(owner, versionId);
    await ownerPool.query("UPDATE model_versions SET status = 'retired' WHERE id = $1", [versionId]);
    const second = await createVersion(db, owner, model.id, "2.0");
    osv.data.advisories = { "GHSA-1": { aliases: ["CVE-1"] } };
    await osv.check();
    expect(await offered(second)).toEqual(["CVE-1 affected"]);
  });

  test("are stored as new answers of the person who takes them over", async () => {
    const { approver, first, second } = await twoVersions("not_affected", "confirm");
    const admin = await makeUser("admin", "Ada");
    const { answers, fromVersion } = await suggestionsFor(db, second);
    expect(fromVersion).toBe("1.0");
    expect(answers[0]).toMatchObject({ reason: "Because", actorName: "Test model_owner" });
    const chosen = { answerIds: answers.map(({ answerId }) => answerId), findingIds: [] };
    await takeOver(db, admin, second, chosen);
    const [, finding] = await listFindings(db, second);
    expect(finding).toMatchObject({
      state: { status: "waiting" },
      answer: { answer: "not_affected", reason: "Taken over from version 1.0: Because", actorName: "Ada" },
    });
    expect(await offered(second)).toEqual([]);
    await expect(takeOver(db, admin, second, chosen)).rejects.toThrow(StaleEdit);
    // A refused answer is not offered again.
    await confirmAll(approver, second, "refuse");
    expect(await statusesOf(second)).toEqual(["CVE-2 open", "CVE-1 open"]);
    expect(await offered(second)).toEqual([]);
    expect(await statusesOf(first)).toEqual(["CVE-2 open", "CVE-1 not_affected"]);
    expect((await verifyHistory(db)).problems).toEqual([]);
  });

  test("name only the last version when they move on", async () => {
    const { owner, second, osv, modelId } = await twoVersions("affected", null);
    const { answers } = await suggestionsFor(db, second);
    await takeOver(db, owner, second, { answerIds: [answers[0].answerId], findingIds: [] });
    const third = await createVersion(db, owner, modelId, "3.0");
    await osv.check();
    const [next] = (await suggestionsFor(db, third)).answers;
    await takeOver(db, owner, third, { answerIds: [next.answerId], findingIds: [] });
    expect((await listFindings(db, third))[1].answer?.reason).toBe("Taken over from version 2.0: Because");
  });

  test("only owner and admins take over, and nothing is no choice", async () => {
    const { owner, approver, second } = await twoVersions("affected", null);
    const { answers } = await suggestionsFor(db, second);
    const chosen = { answerIds: [answers[0].answerId], findingIds: [] };
    for (const actor of [approver, await makeUser("viewer"), await makeUser("model_owner")]) {
      await expect(takeOver(db, actor, second, chosen)).rejects.toThrow(PermissionDenied);
    }
    await expect(takeOver(db, owner, second, { answerIds: [], findingIds: [] })).rejects.toThrow(ValidationFailed);
    await expect(takeOver(db, owner, second, { answerIds: ["x"], findingIds: [] })).rejects.toThrow(StaleEdit);
    expect(await statusesOf(second)).toEqual(["CVE-2 open", "CVE-1 open"]);
  });
});

test("findings by hand are taken over without their answers", async () => {
  const { owner, first, second } = await twoVersions("affected", null);
  await addFinding(db, await makeUser("approver"), first, PROBLEM);
  const [{ id }] = await listFindings(db, first);
  await answerFindings(db, owner, first, { findingIds: [id], answer: "affected", reason: "Known" });
  const { answers, manual } = await suggestionsFor(db, second);
  expect(manual).toMatchObject([{ id, title: PROBLEM.title, state: { status: "affected" } }]);
  await takeOver(db, owner, second, { answerIds: [answers[0].answerId], findingIds: [id] });
  const [copy, ...others] = await listFindings(db, second);
  expect(copy).toMatchObject({ ...PROBLEM, kind: "manual", reporterName: "Test model_owner", answer: null, state: { status: "open" } });
  expect(copy.id).not.toBe(id);
  expect(others.map(({ state }) => state.status)).toEqual(["open", "affected"]);
  expect((await suggestionsFor(db, second)).manual).toEqual([]);
  await expect(takeOver(db, owner, second, { answerIds: [], findingIds: [id] })).rejects.toThrow(StaleEdit);
  expect((await entriesOf(second)).slice(-2).map(({ action }) => action)).toEqual(["add_finding", "answer_findings"]);
  expect(await db.select().from(findings).where(eq(findings.kind, "manual"))).toHaveLength(2);
  expect((await verifyHistory(db)).problems).toEqual([]);
});

test("the first version has no suggestions", async () => {
  const { versionId } = await makeListed(python("torch"));
  expect(await suggestionsFor(db, versionId)).toEqual({ fromVersion: null, answers: [], manual: [] });
});
