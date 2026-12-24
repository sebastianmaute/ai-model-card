import { canonicalJson, sha256 } from "../chain";
import type { FindingState } from "./finding";

type Finding = Readonly<{ id: string; state: Pick<FindingState, "status" | "needsAnswer"> }>;

/** Serious findings without a valid answer, including those that wait for a confirmation. */
export const openFindings = (findings: readonly Finding[]): string[] =>
  findings
    .filter(({ state }) => state.needsAnswer || state.status === "waiting")
    .map(({ id }) => id)
    .toSorted();

/** Changes when the open findings do. Shows whether an approver has seen the current ones. */
export const findingsMark = (findings: readonly Finding[]): string => sha256(canonicalJson(openFindings(findings)));
