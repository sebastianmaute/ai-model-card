import { canonicalJson } from "../chain";
import { hasInvisible } from "../plain-text";
import type { Component, SkipReason } from "./component";
import { ECOSYSTEMS, type EcosystemType } from "./ecosystems";
import { isPossibleName } from "./package-names";

/** Everything that a source is told about a package. */
export type Lookup = Readonly<{ ecosystem: string; name: string; version: string }>;

const EXACT_VERSION = /^v?\d[0-9A-Za-z.+~:_!-]*$/;
/** "4.x", "2.x-dev" for a branch in Composer, and "1.+" as Gradle writes it. */
const WILDCARD = /(?:^|\.)x(?:[.+-]|$)|\+$/i;

/** A source also answers "latest" or "4.x", but not with what the user meant. */
export const isExactVersion = (version: string): boolean => EXACT_VERSION.test(version) && !WILDCARD.test(version);

function isLongTermRelease(version: string): boolean {
  const [year, month] = version.split(".");
  return month === "04" && Number(year) % 2 === 0;
}

function linuxEcosystem(type: string, release: string | null): string | null {
  const [name, version] = (release ?? "").split("-");
  if (type === "deb" && name === "debian") return `Debian:${version}`;
  if (type === "deb" && name === "ubuntu") return `Ubuntu:${version}${isLongTermRelease(version) ? ":LTS" : ""}`;
  if (type === "apk" && name === "alpine") return `Alpine:v${version}`;
  return null;
}

/** Without a regular expression, because one with several stars can take minutes for a hostile name. */
function fits(text: string, pattern: string): boolean {
  const [first, ...others] = pattern.split(/\*+/);
  const last = others.pop();
  if (last === undefined) return text === first;
  const end = text.length - last.length;
  if (end < first.length || !text.startsWith(first) || !text.endsWith(last)) return false;
  let position = first.length;
  for (const part of others) {
    const found = text.indexOf(part, position);
    if (found === -1) return false;
    position = found + part.length;
  }
  return position <= end;
}

function matches(name: string, pattern: string, type: string): boolean {
  // PyPI treats "a_b", "a.b" and "a-b" as the same package. An accent can be part of a letter or a sign of its own.
  // Small letters first, and then capitals, because only this makes "ß", "ẞ" and "ss" the same.
  const same = (text: string) =>
    (type === "pypi" ? text.replaceAll(/[-_.]+/g, "-") : text).normalize("NFC").toLowerCase().toUpperCase().normalize("NFC");
  return fits(same(name), same(pattern));
}

/** What to ask a source about a component, or why it cannot be asked. */
export function lookupOf(
  { type, name, version, release, sourceName, sourceVersion, isInternal }: Component,
  privatePackages: readonly string[],
): { lookup: Lookup } | { skipped: SkipReason } {
  const isPrivate = privatePackages.some(
    (pattern) => matches(name, pattern, type) || (sourceName !== null && matches(sourceName, pattern, type)),
  );
  if (isInternal || isPrivate) return { skipped: "internal" };
  // Nobody would see why a source finds nothing about such a name. Lists from before this was refused can have one.
  if (type === "" || hasInvisible(name) || hasInvisible(sourceName ?? "")) return { skipped: "address" };
  if (!isPossibleName(type, sourceName ?? name)) return { skipped: "address" };
  if (type === "deb" || type === "apk") {
    if (sourceName === null || sourceVersion === null) return { skipped: "source_package" };
    const ecosystem = linuxEcosystem(type, release);
    if (ecosystem === null) return { skipped: "release" };
    if (!isExactVersion(sourceVersion)) return { skipped: "version" };
    return { lookup: { ecosystem, name: sourceName, version: sourceVersion } };
  }
  if (!Object.hasOwn(ECOSYSTEMS, type)) return { skipped: "type" };
  if (!isExactVersion(version)) return { skipped: "version" };
  // OSV misses advisories for builds such as "2.6.0+cu124", which contain the code of 2.6.0.
  const asked = type === "pypi" ? version.replace(/\+.*$/, "") : version;
  return { lookup: { ecosystem: ECOSYSTEMS[type as EcosystemType], name, version: asked } };
}

/** OSV tells "Lodash" and "lodash" apart in these, and answers the wrong one with "nothing found". */
const CASE_SENSITIVE = ["npm", "Go", "RubyGems"];

/** Files and people do not always write names as OSV does, and most of the real ones are in lower case. */
export function spellingsOf(lookup: Lookup): readonly Lookup[] {
  const name = lookup.name.toLowerCase();
  return CASE_SENSITIVE.includes(lookup.ecosystem) && name !== lookup.name ? [lookup, { ...lookup, name }] : [lookup];
}

export const lookupKey = ({ ecosystem, name, version }: Lookup): string => canonicalJson([ecosystem, name, version]);

/** For exports. The stored list stays as it is, because approvals and the history refer to it. */
export const withPrivateMarked = <T extends Component>(list: readonly T[], privatePackages: readonly string[]): T[] =>
  list.map((component) => {
    const result = lookupOf(component, privatePackages);
    return "skipped" in result && result.skipped === "internal" ? { ...component, isInternal: true } : component;
  });
