import { and, desc, eq, lt } from "drizzle-orm";
import { z } from "zod";
import type { Db, DbOrTx } from "@/db/client";
import { modelVersions } from "@/db/schema";
import { StaleEdit } from "@/domain/errors";
import type { Actor } from "@/domain/lifecycle";
import { ANSWERS, canAnswer, type Answer } from "@/domain/vulnerabilities/finding";
import { addEvents, changeFindings, insertManual } from "./finding-events";
import { listFindings, type FindingDetail } from "./finding-queries";
import { readFindings } from "./finding-rows";
import { MAX_AT_ONCE, OUTDATED } from "./findings";
import { parseInput } from "./input";
import { getVersion, type VersionDetail } from "./registry";

/** An answer of the version before that could also apply to a finding here. */
export type Suggestion = Readonly<{
  answerId: string;
  finding: FindingDetail;
  answer: Answer;
  reason: string;
  actorName: string;
}>;
export type Suggestions = Readonly<{
  /** The name of the version before, if there is one. */
  fromVersion: string | null;
  answers: readonly Suggestion[];
  manual: readonly FindingDetail[];
}>;

const NOTHING: Suggestions = { fromVersion: null, answers: [], manual: [] };
const PREFIX = /^Taken over from version .{1,50}?: /;

const namesOf = ({ vulnerabilityId, aliases }: FindingDetail): readonly string[] => [
  ...(vulnerabilityId ? [vulnerabilityId] : []),
  ...aliases,
];

const isSameVulnerability = (a: FindingDetail, b: FindingDetail): boolean =>
  a.componentKey === b.componentKey && namesOf(a).some((name) => namesOf(b).includes(name));

const isSameProblem = (a: FindingDetail, b: FindingDetail): boolean =>
  a.title === b.title && a.description === b.description && a.severity === b.severity && a.url === b.url;

const hasValidAnswer = ({ state }: FindingDetail): boolean => ANSWERS.some((answer) => answer === state.status);

async function suggest(db: DbOrTx, { id, model, createdAt }: VersionDetail): Promise<Suggestions> {
  const [previous] = await db
    .select({ id: modelVersions.id, label: modelVersions.label })
    .from(modelVersions)
    .where(and(eq(modelVersions.modelId, model.id), lt(modelVersions.createdAt, createdAt)))
    .orderBy(desc(modelVersions.createdAt))
    .limit(1);
  if (!previous) return NOTHING;
  const [current, earlier] = [await listFindings(db, id), await listFindings(db, previous.id)];
  const byComponent = Map.groupBy(
    earlier.filter((finding) => finding.kind === "known" && hasValidAnswer(finding)),
    ({ componentKey }) => componentKey,
  );
  const answers = current.flatMap((finding): Suggestion[] => {
    if (finding.kind !== "known" || finding.state.status !== "open" || finding.answer !== null) return [];
    const before = byComponent.get(finding.componentKey)?.find((candidate) => isSameVulnerability(candidate, finding));
    if (!before?.answer || !before.state.latestAnswerId) return [];
    const { answer, reason, actorName } = before.answer;
    const answerId = before.state.latestAnswerId;
    return [{ answerId, finding, answer, reason: reason ?? "", actorName }];
  });
  const manual = earlier.filter(
    (finding) =>
      finding.kind === "manual" && !current.some((other) => other.kind === "manual" && isSameProblem(finding, other)),
  );
  return { fromVersion: previous.label, answers, manual };
}

/** What could be taken over from the version that was created before this one. */
export const suggestionsFor = async (db: DbOrTx, versionId: string): Promise<Suggestions> =>
  suggest(db, await getVersion(db, versionId));

const idList = z.array(z.string()).max(MAX_AT_ONCE, `Choose at most ${MAX_AT_ONCE} at once.`);
const takeOverInput = z
  .object({ answerIds: idList, findingIds: idList })
  .refine(({ answerIds, findingIds }) => answerIds.length + findingIds.length > 0, {
    path: ["answerIds"],
    message: "Choose at least one.",
  });

export type TakeOverInput = Readonly<{
  /** Answers of the version before. */
  answerIds: readonly string[];
  /** Findings that were added to the version before by hand. */
  findingIds: readonly string[];
}>;

/** Stores answers and manual findings again, in the name of the person who takes them over. */
export async function takeOver(db: Db, actor: Actor, versionId: string, input: TakeOverInput): Promise<void> {
  const chosen = parseInput(takeOverInput, input);
  const [answerIds, findingIds] = [new Set(chosen.answerIds), new Set(chosen.findingIds)];
  await changeFindings(db, actor, versionId, canAnswer, async (tx, target, version) => {
    const offered = await suggest(tx, version);
    const answers = offered.answers.filter(({ answerId }) => answerIds.has(answerId));
    const manual = offered.manual.filter(({ id }) => findingIds.has(id));
    if (new Set(answers.map(({ answerId }) => answerId)).size < answerIds.size || manual.length < findingIds.size) {
      throw new StaleEdit(OUTDATED);
    }
    const stored = new Map((await readFindings(tx, target.versionId, true)).map((finding) => [finding.row.id, finding]));
    const events = answers.flatMap(({ finding, answer, reason }) => {
      const found = stored.get(finding.id);
      const text = `Taken over from version ${offered.fromVersion}: ${reason.replace(PREFIX, "")}`;
      return found ? [{ finding: found, kind: "answer" as const, answer, reason: text }] : [];
    });
    return [
      ...(manual.length > 0 ? [await insertManual(tx, target, actor, manual)] : []),
      ...(events.length > 0 ? [await addEvents(tx, target, "answer_findings", actor, events, null)] : []),
    ];
  });
}
