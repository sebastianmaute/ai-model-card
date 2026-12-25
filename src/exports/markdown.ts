import { SECTIONS } from "@/domain/card";
import type { ExportData } from "./data";
import { factsOfExport, vulnerabilityFacts, warningOf } from "./facts";
import { linesOf, seriousFindings } from "./findings";

/** Texts about findings come from outside, so they must not become headings, links or pictures. */
const escaped = (text: string): string =>
  text
    .replaceAll(/\s*\n\s*/g, " ")
    .replaceAll("&", "&amp;")
    // Not every program respects a backslash before HTML.
    .replaceAll("<", "&lt;")
    .replaceAll(/[\\`*_{}[\]()#+\-.!|>~]/g, "\\$&");

function findingsSection(data: ExportData): string[] {
  const findings = seriousFindings(data).map((finding) => {
    const [title, ...lines] = linesOf(finding).map(escaped);
    return [`- ${title}`, ...lines.map((line) => `  - ${line}`)].join("\n");
  });
  return findings.length === 0 ? [] : [`## Serious findings\n\n${findings.join("\n")}`];
}

export function toMarkdown(data: ExportData): string {
  const warning = warningOf(data);
  const facts = [...factsOfExport(data), ...vulnerabilityFacts(data)].map(
    ([label, value]) => `- ${label}: ${value.replaceAll("\n", "\n  ")}`,
  );
  const sections = SECTIONS.map(({ key, title }) => `## ${title}\n\n${data.card[key]}`);
  return [
    `# ${data.model} ${data.version}`,
    ...(warning ? [`**${warning}**`] : []),
    facts.join("\n"),
    ...sections,
    ...findingsSection(data),
    "",
  ].join("\n\n");
}
