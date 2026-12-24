import { canonicalJson, sha256 } from "../chain";
import type { FindingState } from "./finding";

type Finding = Readonly<{ id: string; state: Pick<FindingState, "status" | "needsAnswer"> }>;

/** Serious and without a valid answer. An answer that waits for confirmation is not valid yet. */
export const isOpen = ({ state }: Finding): boolean => state.needsAnswer || state.status === "waiting";

/** The IDs of all open serious findings, always in the same order. */
export const openFindings = (findings: readonly Finding[]): string[] =>
  findings
    .filter(isOpen)
    .map(({ id }) => id)
    .toSorted();

/** Changes when the open findings do. Shows whether an approver has seen the current ones. */
export const findingsMark = (findings: readonly Finding[]): string => sha256(canonicalJson(openFindings(findings)));
