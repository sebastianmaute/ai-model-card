import { asc, eq, sql } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { findingEvents, findings, historyEntries } from "@/db/schema";
import { InvalidTransition, NotFound, PermissionDenied, StaleEdit, ValidationFailed } from "@/domain/errors";
import type { Actor, Role } from "@/domain/lifecycle";
import { findingsMark } from "@/domain/vulnerabilities/findings-mark";
import { answerMark, isSerious, SEVERITIES } from "@/domain/vulnerabilities/finding";
import { listFindings, summariesFor, summaryFor } from "@/services/finding-queries";
import { addFinding, answerFindings, decideOnAnswers } from "@/services/findings";
import { record } from "@/services/history";
import { verifyHistory } from "@/services/integrity";
import { reviewQueue } from "@/services/queries";
import { factsOf, getVersion } from "@/services/registry";
import { approve, reject, retire } from "@/services/workflow";
import { findingsOf, makeListed, python, rated, startOsv, statusesOf } from "./finding-helpers";
import { db, makeDraft, makeUser, ownerPool, submitDraft } from "./helpers";

const OPTIONS = { isSwitchedOn: true, now: new Date() };
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** A draft with one finding for each ID. */
async function withFindings(...ids: string[]) {
  const listed = await makeListed(python("torch"));
  const osv = await startOsv({ torch: ids });
  await osv.check();
  const list = await findingsOf(listed.versionId);
  return { ...listed, osv, ids: list.map(({ id }) => id) };
}
type Prepared = Awaited<ReturnType<typeof withFindings>>;

const answer = (actor: Actor, { versionId, ids }: Prepared, kind: "affected" | "not_affected" | "fixed" = "not_affected", reason = "Not reachable") =>
  answerFindings(db, actor, versionId, { findingIds: ids, answer: kind, reason });

async function waitingAnswers(versionId: string): Promise<string[]> {
  return (await listFindings(db, versionId)).flatMap((finding) => (finding.state.status === "waiting" ? (answerMark(finding) ?? []) : []));
}
const decide = async (actor: Actor, versionId: string, decision: "confirm" | "refuse", reason = "Checked") =>
  decideOnAnswers(db, actor, versionId, { answers: await waitingAnswers(versionId), decision, reason });

const entriesOf = (versionId: string, action: string) =>
  db.select().from(historyEntries).where(eq(historyEntries.versionId, versionId)).orderBy(asc(historyEntries.seq))
    .then((entries) => entries.filter((entry) => entry.action === action));

const markOf = async (versionId: string) => findingsMark(await listFindings(db, versionId));
async function approveIt(actor: Actor, versionId: string, seenFindings: string): Promise<void> {
  const { revision } = await getVersion(db, versionId);
  await approve(db, actor, versionId, { expiresOn: day(30), conditions: null, today: day(0), expectedRevision: revision, seenFindings });
}

test("answers and confirmations change the status, with one history entry each", async () => {
  const prepared = await withFindings("CVE-1", "CVE-2");
  const { owner, versionId, ids } = prepared;
  await answer(owner, prepared, "not_affected", "  Not reachable  ");
  expect(await statusesOf(versionId)).toEqual(["CVE-1 waiting", "CVE-2 waiting"]);
  const approver = await makeUser("approver", "Anton");
  await decide(approver, versionId, "confirm", " ");
  expect(await statusesOf(versionId)).toEqual(["CVE-1 not_affected", "CVE-2 not_affected"]);

  const [answered, ...others] = await entriesOf(versionId, "answer_findings");
  expect(others).toEqual([]);
  expect(answered).toMatchObject({ actorId: owner.id, reason: "Not reachable" });
  const { events } = answered.snapshot as { events: object[] };
  expect(events).toHaveLength(2);
  expect(events).toContainEqual({
    id: expect.any(String),
    findingId: ids[0],
    about: "CVE-1 in torch 1.0",
    componentKey: expect.stringMatching(/^[0-9a-f]{64}$/),
    kind: "answer",
    answer: "not_affected",
    reason: "Not reachable",
    actorId: owner.id,
    at: expect.any(String),
    severity: "high",
    isExploited: false,
    isMalicious: false,
  });
  expect(await entriesOf(versionId, "confirm_answers")).toMatchObject([{ actorId: approver.id, reason: null }]);
  const [detail] = await listFindings(db, versionId);
  expect(detail).toMatchObject({
    vulnerabilityId: "CVE-1",
    isSerious: true,
    answer: { answer: "not_affected", reason: "Not reachable", actorName: "Test model_owner" },
    decision: { kind: "confirm", reason: null, actorName: "Anton" },
  });
  expect((await verifyHistory(db)).problems).toEqual([]);
});

test("a refused answer needs a new one", async () => {
  const prepared = await withFindings("CVE-1");
  const { owner, versionId } = prepared;
  const approver = await makeUser("approver");
  await answer(owner, prepared, "fixed");
  await decide(approver, versionId, "refuse", "No proof");
  expect(await statusesOf(versionId)).toEqual(["CVE-1 open"]);
  expect((await listFindings(db, versionId))[0].decision).toMatchObject({ kind: "refuse", reason: "No proof" });
  await answer(owner, prepared, "affected");
  expect(await statusesOf(versionId)).toEqual(["CVE-1 affected"]);
  expect((await verifyHistory(db)).problems).toEqual([]);
});

describe("who", () => {
  test("only the owner and admins answer", async () => {
    const prepared = await withFindings("CVE-1");
    for (const role of ["viewer", "approver", "model_owner"] satisfies Role[]) {
      await expect(answer(await makeUser(role), prepared)).rejects.toThrow(PermissionDenied);
    }
    await answer(await makeUser("admin"), prepared);
  });

  test("only approvers who did not work on the version confirm, and answering is work", async () => {
    const prepared = await withFindings("CVE-1");
    const { owner, versionId } = prepared;
    // Someone who answered as an admin and became an approver later.
    const former = await makeUser("admin");
    await answer(former, prepared);
    const nowApprover: Actor = { id: former.id, role: "approver" };
    const others = await Promise.all((["viewer", "model_owner", "admin"] as const).map((role) => makeUser(role)));
    for (const actor of [nowApprover, owner, { ...owner, role: "approver" } as const, ...others]) {
      await expect(decide(actor, versionId, "confirm")).rejects.toThrow(PermissionDenied);
    }
    expect((await factsOf(db, versionId)).editorIds).toEqual(new Set([owner.id, former.id]));
    await submitDraft(owner, versionId);
    expect(await reviewQueue(db, nowApprover, OPTIONS)).toMatchObject([{ versionId, canDecide: false }]);
    await expect(approveIt(nowApprover, versionId, await markOf(versionId))).rejects.toThrow(PermissionDenied);

    const independent = await makeUser("approver");
    expect(await reviewQueue(db, independent, OPTIONS)).toMatchObject([{ versionId, canDecide: true }]);
    await decide(independent, versionId, "confirm");
    // Confirming is not work, so the same person can approve.
    await approveIt(independent, versionId, await markOf(versionId));
    expect((await verifyHistory(db)).problems).toEqual([]);
  });

  test("not in rejected or retired versions, but in approved ones", async () => {
    const prepared = await withFindings("CVE-1");
    const { owner, versionId } = prepared;
    const approver = await makeUser("approver");
    await submitDraft(owner, versionId);
    await answer(owner, prepared);
    await approveIt(approver, versionId, await markOf(versionId));
    await decide(approver, versionId, "refuse");
    await answer(owner, prepared);
    await retire(db, owner, versionId, { reason: "Old" });
    await expect(answer(owner, prepared)).rejects.toThrow(InvalidTransition);
    await expect(decide(approver, versionId, "confirm")).rejects.toThrow(InvalidTransition);

    const second = await withFindings("CVE-1");
    await submitDraft(second.owner, second.versionId);
    const { revision } = await getVersion(db, second.versionId);
    await reject(db, approver, second.versionId, { reason: "No", expectedRevision: revision });
    await expect(answer(second.owner, second)).rejects.toThrow(InvalidTransition);
    expect((await verifyHistory(db)).problems).toEqual([]);
  });
});

test("a reason is required, except for confirming", async () => {
  const prepared = await withFindings("CVE-1");
  const { owner, versionId } = prepared;
  for (const reason of ["", " \n", "\u0000"]) await expect(answer(owner, prepared, "affected", reason)).rejects.toThrow(ValidationFailed);
  await answer(owner, prepared);
  const approver = await makeUser("approver");
  await expect(decide(approver, versionId, "refuse", " ")).rejects.toThrow(ValidationFailed);
  await decide(approver, versionId, "confirm", "");
});

test("an unknown answer, no findings and too many are refused", async () => {
  const prepared = await withFindings("CVE-1");
  const { owner, versionId, ids } = prepared;
  await expect(answer(owner, prepared, "maybe" as never)).rejects.toThrow(ValidationFailed);
  await expect(answer(owner, { ...prepared, ids: [] })).rejects.toThrow(ValidationFailed);
  await expect(answer(owner, { ...prepared, ids: Array(501).fill(ids[0]) })).rejects.toThrow(ValidationFailed);
  await answer(owner, { ...prepared, ids: [ids[0], ids[0]] });
  expect(await db.select().from(findingEvents)).toHaveLength(1);
  expect(await statusesOf(versionId)).toEqual(["CVE-1 waiting"]);
});

test("an answer that was replaced cannot be confirmed any more", async () => {
  const prepared = await withFindings("CVE-1", "CVE-2");
  const { owner, versionId, ids } = prepared;
  await answer(owner, prepared);
  const seen = await waitingAnswers(versionId);
  await answer(owner, { ...prepared, ids: [ids[1]] }, "fixed");
  const approver = await makeUser("approver");
  const outdated = { answers: seen, decision: "confirm" as const, reason: "" };
  await expect(decideOnAnswers(db, approver, versionId, outdated)).rejects.toThrow(StaleEdit);
  expect(await statusesOf(versionId)).toEqual(["CVE-1 waiting", "CVE-2 waiting"]);
  await decide(approver, versionId, "confirm");
  const again = { ...outdated, answers: (await listFindings(db, versionId)).map((finding) => answerMark(finding)!) };
  await expect(decideOnAnswers(db, approver, versionId, again)).rejects.toThrow(StaleEdit);
});

test("findings and answers of another version are not found, and nothing is stored", async () => {
  const [first, second] = [await withFindings("CVE-1"), await withFindings("CVE-1")];
  const mixed = { ...first, ids: [...first.ids, ...second.ids] };
  await expect(answer(first.owner, mixed)).rejects.toThrow(NotFound);
  await expect(answer(first.owner, { ...first, ids: ["x"] })).rejects.toThrow(NotFound);
  expect(await db.select().from(findingEvents)).toEqual([]);
  await answer(first.owner, first);
  await answer(second.owner, second);
  const answers = [...(await waitingAnswers(first.versionId)), ...(await waitingAnswers(second.versionId))];
  const decision = { answers, decision: "confirm" as const, reason: "" };
  await expect(decideOnAnswers(db, await makeUser("approver"), first.versionId, decision)).rejects.toThrow(NotFound);
  expect(await statusesOf(first.versionId)).toEqual(["CVE-1 waiting"]);
});

test("a finding that is no longer reported cannot be answered", async () => {
  const prepared = await withFindings("CVE-1");
  prepared.osv.report({});
  await prepared.osv.check();
  await expect(answer(prepared.owner, prepared)).rejects.toThrow(StaleEdit);
});

test("an answer during a check is not lost", async () => {
  const prepared = await withFindings("CVE-1", "CVE-2");
  const { owner, versionId, osv } = prepared;
  for (let round = 0; round < 5; round += 1) {
    const kind = round % 2 === 0 ? "affected" : "not_affected";
    osv.data.advisories = rated(round % 2 === 0 ? "CRITICAL" : "HIGH", "CVE-1", "CVE-2");
    await Promise.all([osv.check(), answer(owner, prepared, kind)]);
    const status = kind === "affected" ? "affected" : "waiting";
    expect(await statusesOf(versionId)).toEqual([`CVE-1 ${status}`, `CVE-2 ${status}`]);
  }
  expect((await verifyHistory(db)).problems).toEqual([]);
});

describe("approval", () => {
  test("is possible with open findings, and records which ones", async () => {
    const { owner, versionId, ids, osv } = await withFindings("CVE-1", "CVE-2", "CVE-3");
    osv.data.advisories = rated("LOW", "CVE-3");
    await osv.check();
    await answerFindings(db, owner, versionId, { findingIds: [ids[0]], answer: "affected", reason: "Known" });
    await submitDraft(owner, versionId);
    await approveIt(await makeUser("approver"), versionId, await markOf(versionId));
    const [entry] = await entriesOf(versionId, "approve");
    expect(entry.snapshot).toMatchObject({ approval: { openFindings: [ids[1]] } });
    expect((await verifyHistory(db)).problems).toEqual([]);
  });

  test("records nothing new for versions without components and findings", async () => {
    const owner = await makeUser("model_owner");
    const versionId = await makeDraft(owner);
    await submitDraft(owner, versionId);
    await approveIt(await makeUser("approver"), versionId, await markOf(versionId));
    const [entry] = await entriesOf(versionId, "approve");
    expect(Object.keys((entry.snapshot as unknown as { approval: object }).approval).toSorted()).toEqual([
      "approvedAt",
      "approverName",
      "expiresOn",
    ]);
  });

  test("is refused if a serious finding appeared since the page was loaded, but not for a minor one", async () => {
    const { owner, versionId, osv } = await withFindings("CVE-1");
    await submitDraft(owner, versionId);
    const approver = await makeUser("approver");
    const seen = await markOf(versionId);
    osv.report({ torch: ["CVE-1", "CVE-2"] });
    await osv.check();
    await expect(approveIt(approver, versionId, seen)).rejects.toThrow(StaleEdit);
    const seenAfterReload = await markOf(versionId);
    osv.report({ torch: ["CVE-1", "CVE-2", "CVE-3"] });
    osv.data.advisories = rated("MODERATE", "CVE-3");
    await osv.check();
    await approveIt(approver, versionId, seenAfterReload);
  });
});

test("an answer cannot be confirmed if the finding got worse since the page was loaded", async () => {
  const prepared = await withFindings("CVE-1");
  const { owner, versionId, osv } = prepared;
  await answer(owner, prepared);
  const approver = await makeUser("approver");
  const answers = await waitingAnswers(versionId);
  osv.data.exploited.push("CVE-1");
  await osv.check();
  await expect(decideOnAnswers(db, approver, versionId, { answers, decision: "confirm", reason: "" })).rejects.toThrow(StaleEdit);
  expect(await statusesOf(versionId)).toEqual(["CVE-1 waiting"]);
  expect((await listFindings(db, versionId))[0].state.hasChanged).toBe(true);
  await decide(approver, versionId, "confirm");
  expect((await listFindings(db, versionId))[0].state).toMatchObject({ status: "not_affected", hasChanged: false });
});

test("a version is not clean once a settled finding got worse, until someone looks at it again", async () => {
  const prepared = await withFindings("CVE-1");
  const { owner, versionId, osv } = prepared;
  const approver = await makeUser("approver");
  const summary = () => summaryFor(db, versionId, { isSwitchedOn: true, now: new Date() });
  await answer(owner, prepared);
  await decide(approver, versionId, "confirm");
  expect(await summary()).toMatchObject({ changed: 0, isClean: true });
  osv.data.exploited.push("CVE-1");
  await osv.check();
  expect(await summary()).toMatchObject({ changed: 1, unanswered: 0, isClean: false });
  await answer(owner, prepared);
  await decide(approver, versionId, "confirm");
  expect(await summary()).toMatchObject({ changed: 0, isClean: true });
});

test("an approval is refused if a settled finding got worse since the page was loaded", async () => {
  const prepared = await withFindings("CVE-1");
  const { owner, versionId, osv } = prepared;
  const approver = await makeUser("approver");
  await answer(owner, prepared);
  await decide(approver, versionId, "confirm");
  await submitDraft(owner, versionId);
  const seen = await markOf(versionId);
  osv.data.exploited.push("CVE-1");
  await osv.check();
  await expect(approveIt(approver, versionId, seen)).rejects.toThrow(StaleEdit);
  await approveIt(approver, versionId, await markOf(versionId));
});

describe("integrity", () => {
  const tamper = (statement: string) =>
    ownerPool.query(`BEGIN; ALTER TABLE finding_events DISABLE TRIGGER USER; ${statement};
      ALTER TABLE finding_events ENABLE TRIGGER USER; COMMIT`);

  test.each([
    ["changed", "UPDATE finding_events SET reason = 'other'", "answers to findings"],
    ["moved in time", "UPDATE finding_events SET at = at - interval '1 day'", "answers to findings"],
    ["removed", "DELETE FROM finding_events", "answers to findings, status of findings"],
    [
      "added",
      `INSERT INTO finding_events (finding_id, kind, actor_id, at, severity, is_exploited)
       SELECT finding_id, 'confirm', actor_id, at + interval '1 minute', severity, is_exploited FROM finding_events`,
      "answers to findings, status of findings",
    ],
    ["status changed", "UPDATE findings SET status = 'not_affected'", "status of findings"],
    ["warning changed", "UPDATE findings SET has_changed = true", "status of findings"],
  ])("an answer that was %s in the database is found", async (_name, statement, what) => {
    const prepared = await withFindings("CVE-1");
    await answer(prepared.owner, prepared);
    await tamper(statement);
    expect((await verifyHistory(db)).problems).toEqual([
      `Version ${prepared.versionId} does not match its history: ${what}.`,
    ]);
  });

  test.each([
    ["hidden", "is_reported = false, status = 'gone'"],
    ["joined into another one", "merged_into = (SELECT id FROM findings WHERE kind = 'known')"],
    ["marked as exploited", "is_exploited = true"],
    ["given a date from which answers count", "answers_count_from = now()"],
  ])("a finding added by hand that was %s in the database is found", async (_name, change) => {
    const { versionId } = await withFindings("CVE-1");
    const problem = { title: "Bias", description: "Wrong for names", severity: "high" as const, url: "" };
    await addFinding(db, await makeUser("approver"), versionId, problem);
    expect((await verifyHistory(db)).problems).toEqual([]);
    // Only needs the rights of the app's own database account.
    await db.execute(sql.raw(`UPDATE findings SET ${change} WHERE kind = 'manual'`));
    expect((await verifyHistory(db)).problems).toEqual([
      `Version ${versionId} does not match its history: findings added by hand.`,
    ]);
  });

  test("findings that were answered together and then became one are not reported", async () => {
    const prepared = await withFindings("GHSA-1", "PYSEC-1");
    const { osv, owner, versionId, ids } = prepared;
    osv.data.advisories = rated("CRITICAL", "PYSEC-1");
    await osv.check();
    for (const order of [ids, ids.toReversed()]) await answer(owner, { ...prepared, ids: order }, "affected");
    osv.data.advisories = {
      "GHSA-1": { aliases: ["CVE-1"], database_specific: { severity: "CRITICAL" } },
      "PYSEC-1": { aliases: ["CVE-1"], database_specific: { severity: "CRITICAL" } },
    };
    await osv.check();
    expect(await findingsOf(versionId)).toMatchObject([{ status: "affected", hasChanged: false }]);
    expect((await verifyHistory(db)).problems).toEqual([]);
  });

  test("a confirmation of the own answer is found, although everything fits together", async () => {
    const prepared = await withFindings("CVE-1");
    const { owner, versionId, ids } = prepared;
    await answer(owner, prepared);
    // Only needs the rights of the app's own database account.
    await db.transaction(async (tx) => {
      const event = {
        findingId: ids[0],
        kind: "confirm" as const,
        answer: null,
        reason: null,
        actorId: owner.id,
        at: new Date(Date.now() + 1_000),
        severity: "high" as const,
        isExploited: false,
        isMalicious: false,
      };
      const [{ id }] = await tx.insert(findingEvents).values(event).returning();
      await tx.update(findings).set({ status: "not_affected" });
      const { model } = await getVersion(tx, versionId);
      const [{ componentKey }] = await findingsOf(versionId);
      const about = { about: "CVE-1 in torch 1.0", componentKey };
      const snapshot = { events: [{ ...event, id, ...about, at: event.at.toISOString() }] };
      await record(tx, { action: "confirm_answers", actorId: owner.id, modelId: model.id, versionId, snapshot });
    });
    expect((await verifyHistory(db)).problems).toEqual([
      `Version ${versionId} breaks the rules: "confirm_answers" by someone who had worked on this version.`,
    ]);
  });
});

describe("summary", () => {
  const options = { isSwitchedOn: true, now: new Date() };

  test("counts what is stored", async () => {
    const { versionId, osv, owner } = await withFindings("CVE-1", "CVE-2");
    expect(await summaryFor(db, versionId, { ...options, now: new Date() })).toMatchObject({
      coverage: "complete",
      unanswered: 2,
      components: 1,
      notChecked: 0,
      isClean: false,
    });
    osv.report({});
    await osv.check();
    expect(await summaryFor(db, versionId, { ...options, now: new Date() })).toMatchObject({ isClean: true });
    expect(await summaryFor(db, versionId, { isSwitchedOn: false, now: new Date() })).toMatchObject({ coverage: "off", isClean: false });
    const empty = await makeDraft(owner);
    const both = await summariesFor(db, [versionId, empty], { ...options, now: new Date() });
    expect(both.get(empty)).toMatchObject({ coverage: "no_list", components: 0 });
    expect(both.get(versionId)).toMatchObject({ isClean: true });
    expect((await summariesFor(db, [], options)).size).toBe(0);
  });

  test("SQL and the rule agree on what is serious", async () => {
    const { versionId, ids } = await withFindings("CVE-1");
    for (const severity of SEVERITIES) {
      for (const [isExploited, isMalicious] of [[false, false], [true, false], [false, true]]) {
        await db.update(findings).set({ severity, isExploited, isMalicious }).where(eq(findings.id, ids[0]));
        const { unanswered, minor } = await summaryFor(db, versionId, { ...options, now: new Date() });
        expect([unanswered, minor]).toEqual(isSerious({ severity, isExploited, isMalicious }) ? [1, 0] : [0, 1]);
      }
    }
  });
});
