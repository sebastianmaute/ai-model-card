import type { CardSnapshot } from "@/db/schema";
import type { VersionRecord } from "@/domain/version-state";
import type { VersionDetail } from "./registry";

/** Everything a reviewer sees, so that history proves what a decision was about. */
export function snapshotOf(version: VersionDetail): CardSnapshot {
  const { name, origin, provider, ownerId } = version.model;
  return {
    ...version.card,
    ...version.details,
    risk: version.risk,
    label: version.label,
    model: { name, origin, provider, ownerId },
    ...(version.components ? { components: version.components } : {}),
  };
}

export const recordOf = (version: VersionDetail): VersionRecord & Pick<VersionDetail, "status"> & { snapshot: CardSnapshot } => ({
  status: version.status,
  submitterId: version.submitterId,
  approverId: version.approverId,
  approverName: version.approverName,
  approvedAt: version.approvedAt?.toISOString() ?? null,
  expiresOn: version.expiresOn,
  conditions: version.conditions,
  snapshot: snapshotOf(version),
});
