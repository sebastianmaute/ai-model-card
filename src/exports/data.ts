import type { Card } from "@/domain/card";
import type { Details } from "@/domain/details";
import { effectiveStatus, type Origin, type Risk, type Status } from "@/domain/lifecycle";
import type { VersionDetail } from "@/services/registry";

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
}>;

export function exportData(version: VersionDetail, today: string, now = new Date()): ExportData {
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
  };
}
