import { canonicalJson } from "../chain";
import type { Component, SkipReason } from "./component";
import { ECOSYSTEMS, type EcosystemType } from "./ecosystems";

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

const escaped = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");

function matches(name: string, pattern: string, type: string): boolean {
  // PyPI treats "a_b", "a.b" and "a-b" as the same package.
  const same = (text: string) => (type === "pypi" ? text.replaceAll(/[-_.]+/g, "-") : text);
  const parts = same(pattern).split(/\*+/).map(escaped);
  return new RegExp(`^${parts.join(".*")}$`, "i").test(same(name));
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
  if (type === "") return { skipped: "address" };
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

export const lookupKey = ({ ecosystem, name, version }: Lookup): string => canonicalJson([ecosystem, name, version]);
