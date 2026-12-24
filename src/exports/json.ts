import type { ExportData } from "./data";

export function toJson(data: ExportData): string {
  return JSON.stringify(data, null, 2);
}
