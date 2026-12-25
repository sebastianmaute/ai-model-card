import type { FindingDetail } from "@/services/finding-queries";
import type { ExportData } from "./data";
import { noticesOf, seriousFindings } from "./findings";

const findingOf = (finding: FindingDetail) => ({
  id: finding.vulnerabilityId,
  component: finding.componentName === null ? null : `${finding.componentName} ${finding.componentVersion}`,
  title: finding.title,
  description: finding.description,
  severity: finding.severity,
  isExploited: finding.isExploited,
  isMalicious: finding.isMalicious,
  fixedIn: finding.fixedIn,
  url: finding.url,
  status: finding.state.status,
  hasChangedSinceAnswer: finding.state.hasChanged,
  answer: finding.answer,
  decision: finding.decision,
});

export function toJson(data: ExportData): string {
  const { checkedAt, notChecked } = data.vulnerabilities;
  const vulnerabilities = {
    notice: noticesOf(data),
    checkedAt,
    componentsNotChecked: notChecked,
    serious: seriousFindings(data).map(findingOf),
  };
  // "findings" would also contain the less serious ones, and is left out by being undefined.
  return JSON.stringify({ ...data, components: data.components.length, findings: undefined, vulnerabilities }, null, 2);
}
