import { ANSWER_LABELS, FINDING_STATUS_LABELS, SEVERITY_LABELS } from "@/lib/labels";
import { noticeOf } from "@/lib/vulnerability-notice";
import type { FindingDetail } from "@/services/finding-queries";
import type { ExportData } from "./data";

/** Everything that readable exports say about vulnerabilities in general. */
export const noticesOf = (data: ExportData): string[] => noticeOf(data.vulnerabilities).map(({ text }) => text);

export const currentFindings = ({ findings }: ExportData): FindingDetail[] =>
  findings.filter(({ state }) => state.status !== "gone");
export const seriousFindings = (data: ExportData): FindingDetail[] =>
  currentFindings(data).filter(({ isSerious }) => isSerious);

/** One finding as short lines of plain text. The first one is its title. */
export function linesOf(finding: FindingDetail): readonly [string, ...string[]] {
  const { vulnerabilityId, componentName, componentVersion, title, severity, isExploited, isMalicious } = finding;
  const { fixedIn, state, answer, decision } = finding;
  const name = vulnerabilityId ? `${vulnerabilityId} in ${componentName} ${componentVersion}: ${title}` : title;
  const facts = [
    `Severity: ${SEVERITY_LABELS[severity]}`,
    ...(isExploited ? ["Exploited"] : []),
    ...(isMalicious ? ["Malicious package"] : []),
    ...(fixedIn.length > 0 ? [`Fixed in ${fixedIn.join(", ")}`] : []),
    `Status: ${FINDING_STATUS_LABELS[state.status]}`,
  ];
  return [
    name,
    facts.join(". "),
    ...(answer ? [`Answer by ${answer.actorName}, ${answer.at}: ${ANSWER_LABELS[answer.answer]}. ${answer.reason ?? ""}`] : []),
    ...(decision
      ? [
          `${decision.kind === "confirm" ? "Confirmed" : "Refused"} by ${decision.actorName}, ${decision.at}. ${decision.reason ?? ""}`.trim(),
        ]
      : []),
    ...(state.hasChanged ? ["Changed since this answer"] : []),
  ];
}
