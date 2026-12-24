import { SKIP_REASONS, type SkipReason } from "@/domain/vulnerabilities/component";
import { lookupOf, spellingsOf } from "@/domain/vulnerabilities/lookup";
import type { Ignored } from "./package-url";
import type { SbomContent } from "./read";

const MAX_EXAMPLES = 100;

export type SbomPreview = Readonly<{
  total: number;
  /** Everything that a source will be told, in the form it is told. */
  sent: readonly string[];
  skipped: readonly Readonly<{ reason: SkipReason; count: number; names: readonly string[] }>[];
  ignored: Readonly<{ count: number; examples: readonly Ignored[] }>;
}>;

export function previewOf({ components, ignored }: SbomContent, privatePackages: readonly string[]): SbomPreview {
  const results = components.map((component) => ({ name: component.name, result: lookupOf(component, privatePackages) }));
  const sent = results.flatMap(({ result }) =>
    "lookup" in result
      ? spellingsOf(result.lookup).map(({ ecosystem, name, version }) => `${ecosystem}: ${name} ${version}`)
      : [],
  );
  const skipped = SKIP_REASONS.map((reason) => {
    const names = results.flatMap(({ name, result }) => ("skipped" in result && result.skipped === reason ? name : []));
    return { reason, count: names.length, names: names.slice(0, MAX_EXAMPLES) };
  });
  return {
    total: components.length,
    sent: [...new Set(sent)].toSorted(),
    skipped: skipped.filter(({ count }) => count > 0),
    ignored: { count: ignored.length, examples: ignored.slice(0, MAX_EXAMPLES) },
  };
}
