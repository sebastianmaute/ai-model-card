import { canonicalJson, sha256 } from "../chain";
import type { FindingFacts, FindingState } from "./finding";

type Finding = Readonly<{ id: string; state: Pick<FindingState, "status" | "needsAnswer"> }>;

/** Serious and without a valid answer. An answer that waits for confirmation is not valid yet. */
export const isOpen = ({ state }: Finding): boolean => state.needsAnswer || state.status === "waiting";

/** The IDs of all open serious findings, always in the same order. */
export const openFindings = (findings: readonly Finding[]): string[] =>
  findings
    .filter(isOpen)
    .map(({ id }) => id)
    .toSorted();

type SeenFinding = Finding &
  Pick<FindingFacts, "severity" | "isExploited" | "isMalicious"> &
  Readonly<{ state: Pick<FindingState, "hasChanged"> }>;

/** Changes with everything that an approver has to know: which findings are open or got worse, and how bad they are. */
export const findingsMark = (findings: readonly SeenFinding[]): string =>
  sha256(
    canonicalJson(
      findings
        .filter((finding) => isOpen(finding) || finding.state.hasChanged)
        .map(({ id, severity, isExploited, isMalicious }) => [id, severity, isExploited, isMalicious].join(" "))
        .toSorted(),
    ),
  );
