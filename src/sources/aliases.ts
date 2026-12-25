type Named = Readonly<{ id: string; aliases: readonly string[]; upstream: readonly string[] }>;

/** Linux distributions collect several vulnerabilities in one advisory, such as DSA-5678. */
const isCollection = ({ upstream }: Named): boolean => upstream.length > 1;

/** For Linux packages, the CVE number is not an alias but the only "upstream" entry. */
export const namesOf = (advisory: Named): readonly string[] => [
  advisory.id,
  ...advisory.aliases,
  ...(isCollection(advisory) ? [] : advisory.upstream),
];

/**
 * Joins advisories that share a name, also through a third one. Collections are left out
 * if everything in them is reported anyway, and otherwise stand for themselves.
 */
export function groupByAlias<T extends Named>(advisories: readonly T[]): T[][] {
  const reported = new Set(advisories.filter((advisory) => !isCollection(advisory)).flatMap(namesOf));
  const useful = advisories.filter(
    (advisory) => !isCollection(advisory) || !advisory.upstream.every((id) => reported.has(id)),
  );
  // Every name points to the group it belongs to. Joining two groups moves the later one into the earlier one.
  const groups = new Map<number, readonly T[]>();
  const groupOfName = new Map<string, number>();
  useful.forEach((advisory, index) => {
    const names = namesOf(advisory);
    const joined = [...new Set(names.flatMap((name) => groupOfName.get(name) ?? []))].toSorted((a, b) => a - b);
    const target = joined[0] ?? index;
    const members = [...joined.flatMap((group) => groups.get(group) ?? []), advisory];
    for (const group of joined.slice(1)) groups.delete(group);
    groups.set(target, members);
    for (const name of members.flatMap(namesOf)) groupOfName.set(name, target);
  });
  return [...groups.entries()].toSorted(([a], [b]) => a - b).map(([, members]) => [...members]);
}

const PREFERRED = [/^CVE-/, /^GHSA-/];

/** The same for every order, so that a finding keeps its name. */
export function mainIdOf(ids: readonly string[]): string {
  const sorted = ids.toSorted();
  for (const pattern of PREFERRED) {
    const found = sorted.find((id) => pattern.test(id));
    if (found) return found;
  }
  return sorted[0];
}
