import type { Details } from "@/domain/details";

export const DETAIL_LABELS: Readonly<Record<keyof Details, string>> = {
  license: "Licence",
  baseModel: "Base model",
  datasets: "Datasets",
  downloadUrl: "Download address",
  sha256: "SHA-256 of the model file",
  logLocation: "Where the logs are kept",
  logRetentionMonths: "Months the logs are kept",
};

export type DetailRow = readonly [key: keyof Details, label: string, value: string];

/** The details that were given, ready to show. Snapshots can lack those that were added to the app later. */
export function detailRows(details: Partial<Details>): readonly DetailRow[] {
  return (Object.keys(DETAIL_LABELS) as (keyof Details)[])
    .map((key) => [key, DETAIL_LABELS[key], String(details[key] ?? "")] as const)
    .filter(([, , value]) => value !== "");
}
