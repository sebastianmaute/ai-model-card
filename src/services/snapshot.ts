import type { CardSnapshot } from "@/db/schema";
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
  };
}
