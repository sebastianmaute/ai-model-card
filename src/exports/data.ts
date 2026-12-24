import type { Card } from "@/domain/card";
import type { Details } from "@/domain/details";
import { effectiveStatus, type Origin, type Risk, type Status } from "@/domain/lifecycle";
import type { Component } from "@/domain/vulnerabilities/component";
import type { VulnerabilitySummary } from "@/domain/vulnerabilities/summary";
import type { FindingDetail } from "@/services/finding-queries";
import type { VersionDetail } from "@/services/registry";

/** What is known about the software that a version runs with. */
export type VulnerabilityData = Readonly<{
  components: readonly Component[];
  findings: readonly FindingDetail[];
  vulnerabilities: VulnerabilitySummary;
}>;

/** Everything an export shows. Dates are text: `YYYY-MM-DD`, or ISO with a time. */
export type ExportData = Readonly<{
  id: string;
  modelId: string;
  model: string;
  version: string;
  origin: Origin;
  provider: string | null;
  owner: string;
  risk: Risk;
  status: Status;
  conditions: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  expiresOn: string | null;
  createdAt: string;
  exportedOn: string;
  exportedAt: string;
  card: Card;
  details: Details;
}> &
  VulnerabilityData;

export function exportData(
  version: VersionDetail,
  today: string,
  { components, findings, vulnerabilities }: VulnerabilityData,
  now = new Date(),
): ExportData {
  return {
    id: version.id,
    modelId: version.model.id,
    model: version.model.name,
    version: version.label,
    origin: version.model.origin,
    provider: version.model.provider,
    owner: version.model.ownerName,
    risk: version.risk,
    status: effectiveStatus(version.status, version.expiresOn, today),
    conditions: version.conditions,
    approvedBy: version.approverName,
    approvedAt: version.approvedAt?.toISOString() ?? null,
    expiresOn: version.expiresOn,
    createdAt: version.createdAt.toISOString(),
    exportedOn: today,
    exportedAt: now.toISOString(),
    card: version.card,
    details: version.details,
    components,
    findings,
    vulnerabilities,
  };
}
