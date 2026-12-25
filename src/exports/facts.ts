import { ORIGIN_LABELS, RISK_LABELS, STATUS_LABELS } from "@/lib/labels";
import { detailRows } from "@/lib/detail-rows";
import type { ExportData } from "./data";
import { noticesOf } from "./findings";

type Fact = readonly [label: string, value: string];

/** The lines above the card in readable exports. Leaves out what does not apply. */
export function factsOfExport(data: ExportData): Fact[] {
  const facts: readonly (readonly [string, string | null])[] = [
    ["Status", STATUS_LABELS[data.status]],
    ["Conditions", data.conditions],
    ["Approved by", data.approvedBy],
    ["Approved at", data.approvedAt],
    ["Valid until", data.expiresOn],
    ["Risk", RISK_LABELS[data.risk]],
    ["Owner", data.owner],
    ["Origin", ORIGIN_LABELS[data.origin]],
    ["Provider", data.provider],
    ...detailRows(data.details).map(([, label, value]) => [label, value] as const),
    ["Exported on", data.exportedOn],
  ];
  return facts.filter((fact): fact is Fact => fact[1] !== null);
}

/** The lines about components and vulnerabilities in readable exports. */
export function vulnerabilityFacts(data: ExportData): Fact[] {
  const { checkedAt } = data.vulnerabilities;
  const notices = noticesOf(data);
  return [
    ["Components", String(data.components.length)],
    ...(checkedAt ? [["Last vulnerability check", checkedAt.toISOString()] as const] : []),
    ...(notices.length > 0 ? [["Vulnerabilities", notices.join("; ")] as const] : []),
  ];
}

export function warningOf(data: ExportData): string | null {
  if (data.status === "expired") return "Do not use: approval has expired";
  if (data.status === "retired") return "Do not use: this version is retired";
  return data.status === "approved" ? null : "Not approved for use";
}
