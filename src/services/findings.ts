import { randomUUID } from "node:crypto";
import { and, count, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Db, Tx } from "@/db/client";
import { findingEvents, findings, modelVersions, type HistoryAction } from "@/db/schema";
import { InvalidTransition, NotFound, PermissionDenied, StaleEdit } from "@/domain/errors";
import type { Actor, VersionFacts } from "@/domain/lifecycle";
import {
  ANSWERS,
  canAnswer,
  canConfirm,
  isOpenForAnswers,
  stateOf,
  type Answer,
  type FindingEvent,
  type FindingStatus,
} from "@/domain/vulnerabilities/finding";
import { factsFrom, readFindings, type FindingWithEvents, type StoredFinding } from "./finding-rows";
import { record } from "./history";
import { parseId, parseInput, text } from "./input";
import { factsOf, getVersion } from "./registry";

const MAX_REASON_LENGTH = 5_000;
const MAX_AT_ONCE = 500;

const ids = (nothing: string) =>
  z.array(z.string()).min(1, nothing).max(MAX_AT_ONCE, `Choose at most ${MAX_AT_ONCE} at once.`);
const optionalReason = text(MAX_REASON_LENGTH).trim();
const requiredReason = optionalReason.min(1, "Enter a reason.");

const answerInput = z.object({
  findingIds: ids("Choose at least one finding."),
  answer: z.enum(ANSWERS, "Choose an answer."),
  reason: requiredReason,
});
const answerIds = ids("Choose at least one answer.");
const decisionInput = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("confirm"), answerIds, reason: optionalReason }),
  z.object({ decision: z.literal("refuse"), answerIds, reason: requiredReason }),
]);

export type AnswerInput = Readonly<{ findingIds: readonly string[]; answer: Answer; reason: string }>;
export type DecisionInput = Readonly<{
  /** The answers that were on the page, so that nobody confirms one they have not seen. */
  answerIds: readonly string[];
  decision: "confirm" | "refuse";
  reason: string;
}>;

const OUTDATED = "These findings have changed since you opened the page, so nothing was saved. Reload the page and try again.";

const nameOf = (row: StoredFinding): string =>
  row.componentName === null ? row.title : `${row.vulnerabilityId} in ${row.componentName} ${row.componentVersion}`;

/** Locks the version, so that a check and other answers wait until this is saved. */
async function changeFindings(
  db: Db,
  actor: Actor,
  versionId: string,
  isAllowed: (actor: Actor, facts: VersionFacts) => boolean,
  change: (tx: Tx, versionId: string, modelId: string) => Promise<void>,
): Promise<void> {
  const id = parseId(versionId);
  await db.transaction(async (tx) => {
    await tx.select({ id: modelVersions.id }).from(modelVersions).where(eq(modelVersions.id, id)).for("no key update");
    const { model } = await getVersion(tx, id);
    const facts = await factsOf(tx, id);
    if (!isOpenForAnswers(facts.status)) throw new InvalidTransition();
    if (!isAllowed(actor, facts)) throw new PermissionDenied();
    await change(tx, id, model.id);
  });
}

type NewEvent = Pick<FindingEvent, "kind" | "answer" | "reason">;

/** Later than everything that already counts, so that the order is never a tie. */
function timeAfter({ row, events }: FindingWithEvents, now: Date): Date {
  const earlier = [row.answersCountFrom?.getTime() ?? 0, ...events.map(({ at }) => Date.parse(at))];
  return new Date(Math.max(now.getTime(), ...earlier.map((time) => time + 1)));
}

/** Saves the same event for several findings, with one history entry for all of them. */
async function addEvents(
  tx: Tx,
  version: Readonly<{ versionId: string; modelId: string }>,
  action: HistoryAction,
  actor: Actor,
  chosen: readonly FindingWithEvents[],
  content: NewEvent,
): Promise<void> {
  const now = new Date();
  const added = chosen.map((finding) => {
    const { id: findingId, severity, isExploited } = finding.row;
    const at = timeAfter(finding, now);
    return { finding, at, event: { id: randomUUID(), findingId, ...content, actorId: actor.id, severity, isExploited } };
  });
  await tx.insert(findingEvents).values(added.map(({ event, at }) => ({ ...event, at })));
  const events = added.map(({ finding, event, at }) => ({ ...event, at: at.toISOString(), about: nameOf(finding.row) }));
  const byStatus = Map.groupBy(added, ({ finding, event, at }): FindingStatus => {
    return stateOf(factsFrom(finding.row), [...finding.events, { ...event, at: at.toISOString() }]).status;
  });
  for (const [status, group] of byStatus) {
    await tx.update(findings).set({ status }).where(inArray(findings.id, group.map(({ event }) => event.findingId)));
  }
  await record(tx, { action, actorId: actor.id, ...version, reason: content.reason, snapshot: { events } });
}

/** Explains why something chosen is not there: unknown here, or only outdated. */
async function refuse(isKnown: () => Promise<boolean>, chosenIds: readonly string[]): Promise<never> {
  const areIds = chosenIds.every((id) => z.guid().safeParse(id).success);
  if (areIds && (await isKnown())) throw new StaleEdit(OUTDATED);
  throw new NotFound();
}

export async function answerFindings(db: Db, actor: Actor, versionId: string, input: AnswerInput): Promise<void> {
  const { findingIds, answer, reason } = parseInput(answerInput, input);
  const wanted = [...new Set(findingIds)];
  await changeFindings(db, actor, versionId, canAnswer, async (tx, id, modelId) => {
    const current = new Map((await readFindings(tx, id, true)).map((finding) => [finding.row.id, finding]));
    const chosen = wanted.flatMap((findingId) => current.get(findingId) ?? []);
    if (chosen.length < wanted.length) {
      await refuse(async () => {
        const [{ total }] = await tx
          .select({ total: count() })
          .from(findings)
          .where(and(eq(findings.versionId, id), inArray(findings.id, wanted)));
        return total === wanted.length;
      }, wanted);
    }
    if (chosen.some(({ row }) => !row.isReported)) throw new StaleEdit(OUTDATED);
    await addEvents(tx, { versionId: id, modelId }, "answer_findings", actor, chosen, { kind: "answer", answer, reason });
  });
}

/** Confirms or refuses answers that wait for it. */
export async function decideOnAnswers(db: Db, actor: Actor, versionId: string, input: DecisionInput): Promise<void> {
  const { answerIds: chosenIds, decision, reason } = parseInput(decisionInput, input);
  const wanted = [...new Set(chosenIds)];
  await changeFindings(db, actor, versionId, canConfirm, async (tx, id, modelId) => {
    const waiting = new Map(
      (await readFindings(tx, id, true)).flatMap((finding) => {
        const { status, latestAnswerId } = stateOf(factsFrom(finding.row), finding.events);
        return status === "waiting" && latestAnswerId ? [[latestAnswerId, finding] as const] : [];
      }),
    );
    const chosen = wanted.flatMap((answerId) => waiting.get(answerId) ?? []);
    if (chosen.length < wanted.length) {
      await refuse(async () => {
        const [{ total }] = await tx
          .select({ total: count() })
          .from(findingEvents)
          .innerJoin(findings, eq(findings.id, findingEvents.findingId))
          .where(and(eq(findings.versionId, id), inArray(findingEvents.id, wanted)));
        return total === wanted.length;
      }, wanted);
    }
    const action = decision === "confirm" ? "confirm_answers" : "refuse_answers";
    const event = { kind: decision, answer: null, reason: reason || null };
    await addEvents(tx, { versionId: id, modelId }, action, actor, chosen, event);
  });
}
