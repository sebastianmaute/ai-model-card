import { SECTIONS } from "@/domain/card";
import type { ExportData } from "./data";
import { factsOfExport, warningOf } from "./facts";

export function toMarkdown(data: ExportData): string {
  const warning = warningOf(data);
  const facts = factsOfExport(data).map(([label, value]) => `- ${label}: ${value.replaceAll("\n", "\n  ")}`);
  const sections = SECTIONS.map(({ key, title }) => `## ${title}\n\n${data.card[key]}`);
  return [`# ${data.model} ${data.version}`, ...(warning ? [`**${warning}**`] : []), facts.join("\n"), ...sections, ""].join(
    "\n\n",
  );
}
