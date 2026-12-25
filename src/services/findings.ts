import { and, count, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { findingEvents, findings } from "@/db/schema";
import { isSecureAddress } from "@/domain/details";
import { COPY_AND_RELOAD, NotFound, StaleEdit } from "@/domain/errors";
import type { Actor } from "@/domain/lifecycle";
import {
  ANSWERS,
  SEVERITIES,
  answerIdOf,
  answerMark,
  canAnswer,
  canConfirm,
  canReport,
  stateOf,
  type Answer,
  type Severity,
} from "@/domain/vulnerabilities/finding";
import { addEvents, changeFindings, insertManual } from "./finding-events";
import { factsFrom, readFindings } from "./finding-rows";
import { line, parseInput, text } from "./input";

const MAX_REASON_LENGTH = 5_000;
const MAX_TITLE_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 5_000;
const MAX_URL_LENGTH = 2_000;
export const MAX_AT_ONCE = 500;

const ids = (nothing: string) =>
  z.array(z.string()).min(1, nothing).max(MAX_AT_ONCE, `Choose at most ${MAX_AT_ONCE} at once.`);
const optionalReason = text(MAX_REASON_LENGTH).trim();
const requiredReason = optionalReason.min(1, "Enter a reason.");

const answerInput = z.object({
  findingIds: ids("Choose at least one finding."),
  answer: z.enum(ANSWERS, "Choose an answer."),
  reason: requiredReason,
});
const answers = ids("Choose at least one answer.");
const decisionInput = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("confirm"), answers, reason: optionalReason }),
  z.object({ decision: z.literal("refuse"), answers, reason: requiredReason }),
]);

const problemInput = z.object({
  title: line(MAX_TITLE_LENGTH).min(1, "Enter a title."),
  description: text(MAX_DESCRIPTION_LENGTH).trim(),
  severity: z.enum(SEVERITIES, "Choose a severity."),
  url: text(MAX_URL_LENGTH)
    .trim()
    .refine((url) => url === "" || isSecureAddress(url), "Enter an address that starts with https://."),
});

export type NewFinding = Readonly<{ title: string; description: string; severity: Severity; url: string }>;
export type AnswerInput = Readonly<{ findingIds: readonly string[]; answer: Answer; reason: string }>;
export type DecisionInput = Readonly<{
  /** `answerMark` of the answers that were on the page, so that nobody confirms something they have not seen. */
  answers: readonly string[];
  decision: "confirm" | "refuse";
  reason: string;
}>;

export const OUTDATED = `These findings have changed since you opened the page, so nothing was saved. ${COPY_AND_RELOAD}`;

/** Explains why something chosen is not there: unknown here, or only outdated. */
async function refuse(isKnown: () => Promise<boolean>, chosenIds: readonly string[]): Promise<never> {
  const areIds = chosenIds.every((id) => z.guid().safeParse(id).success);
  if (areIds && (await isKnown())) throw new StaleEdit(OUTDATED);
  throw new NotFound();
}

export async function answerFindings(db: Db, actor: Actor, versionId: string, input: AnswerInput): Promise<void> {
  const { findingIds, answer, reason } = parseInput(answerInput, input);
  const wanted = [...new Set(findingIds)];
  await changeFindings(db, actor, versionId, canAnswer, async (tx, target) => {
    const current = new Map((await readFindings(tx, target.versionId, true)).map((finding) => [finding.row.id, finding]));
    const chosen = wanted.flatMap((findingId) => current.get(findingId) ?? []);
    if (chosen.length < wanted.length) {
      await refuse(async () => {
        const [{ total }] = await tx
          .select({ total: count() })
          .from(findings)
          .where(and(eq(findings.versionId, target.versionId), inArray(findings.id, wanted)));
        return total === wanted.length;
      }, wanted);
    }
    if (chosen.some(({ row }) => !row.isReported)) throw new StaleEdit(OUTDATED);
    const events = chosen.map((finding) => ({ finding, kind: "answer" as const, answer, reason }));
    return [await addEvents(tx, target, "answer_findings", actor, events, reason)];
  });
}

/** Confirms or refuses answers that wait for it. */
export async function decideOnAnswers(db: Db, actor: Actor, versionId: string, input: DecisionInput): Promise<void> {
  const { answers: marks, decision, reason } = parseInput(decisionInput, input);
  const wanted = [...new Set(marks)];
  const wantedIds = [...new Set(wanted.map(answerIdOf))];
  await changeFindings(db, actor, versionId, canConfirm, async (tx, target) => {
    const waiting = new Map(
      (await readFindings(tx, target.versionId, true)).flatMap((finding) => {
        const state = stateOf(factsFrom(finding.row), finding.events);
        const mark = answerMark({ ...finding.row, state });
        return state.status === "waiting" && mark ? [[mark, finding] as const] : [];
      }),
    );
    const chosen = wanted.flatMap((mark) => waiting.get(mark) ?? []);
    if (chosen.length < wanted.length) {
      await refuse(async () => {
        const [{ total }] = await tx
          .select({ total: count() })
          .from(findingEvents)
          .innerJoin(findings, eq(findings.id, findingEvents.findingId))
          .where(and(eq(findings.versionId, target.versionId), inArray(findingEvents.id, wantedIds)));
        return total === wantedIds.length;
      }, wantedIds);
    }
    const action = decision === "confirm" ? "confirm_answers" : "refuse_answers";
    const events = chosen.map((finding) => ({ finding, kind: decision, answer: null, reason: reason || null }));
    return [await addEvents(tx, target, action, actor, events, reason || null)];
  });
}

/** Adds a problem of the model itself, which no source knows. It cannot be edited or deleted afterwards. */
export async function addFinding(db: Db, actor: Actor, versionId: string, input: NewFinding): Promise<void> {
  const problem = parseInput(problemInput, input);
  await changeFindings(db, actor, versionId, canReport, async (tx, target) => [
    await insertManual(tx, target, actor, [problem]),
  ]);
}
