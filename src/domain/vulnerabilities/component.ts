import { canonicalJson, sha256 } from "../chain";

/** One package that a model version runs with. */
export type Component = Readonly<{
  /** The type in package addresses: "pypi", "npm", "deb", … Empty if the file has no usable address for it. */
  type: string;
  /** As its ecosystem writes it: "@angular/core", "org.x:lib" */
  name: string;
  /** Empty if the file does not state one. */
  version: string;
  /** Linux packages only: "debian-12", "ubuntu-22.04", "alpine-3.18" */
  release: string | null;
  /** Linux packages only. Vulnerabilities are listed under the source package. */
  sourceName: string | null;
  sourceVersion: string | null;
  /** From a repository that is not public, so its name must not leave the network. */
  isInternal: boolean;
}>;

/** Why a component cannot be checked. "address" means that nobody can tell which package it is. "release" means that the source does not know the Linux release, and "refused" that it does not accept the question. */
export const SKIP_REASONS = ["address", "type", "version", "source_package", "release", "internal", "refused"] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

/** Marks internal packages in our CycloneDX exports, and in files that are read. */
export const INTERNAL_PROPERTY = "model-card-registry:internal";

export const MAX_COMPONENTS = 5_000;
export const MAX_NAME_LENGTH = 300;
export const MAX_VERSION_LENGTH = 200;

/** Identifies a package in a list. A hash, because names can be too long for a database index. */
export const componentKey = ({ type, name, version, release }: Component): string =>
  sha256(canonicalJson([type, name, version, release]));

/** The same for every order of the same components. */
export function componentListHash(list: readonly Component[]): string {
  const lines = list.map(({ type, name, version, release, sourceName, sourceVersion, isInternal }) =>
    canonicalJson({ type, name, version, release, sourceName, sourceVersion, isInternal }),
  );
  return sha256(canonicalJson(lines.toSorted()));
}

/** Keeps each package once. If any entry says that it is internal, it is. */
export function withoutDuplicates(list: readonly Component[]): Component[] {
  const byKey = new Map<string, Component>();
  for (const component of list) {
    const key = componentKey(component);
    const known = byKey.get(key);
    byKey.set(key, known ? { ...known, isInternal: known.isInternal || component.isInternal } : component);
  }
  return [...byKey.values()];
}
