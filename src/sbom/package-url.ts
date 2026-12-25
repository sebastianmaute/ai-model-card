import { PackageURL } from "packageurl-js";
import { hasInvisible, printable } from "@/domain/plain-text";
import { MAX_NAME_LENGTH, MAX_VERSION_LENGTH, type Component } from "@/domain/vulnerabilities/component";
import { isInternalPlace, isPublic, isPublicCode } from "./repositories";

const MAX_TYPE_LENGTH = 50;
const LINUX_TYPES = ["deb", "apk"];
/** Addresses of these are often in lower case, but OSV only finds the original spelling. */
const CASE_SENSITIVE_TYPES = ["golang", "npm"];

/** What a file says about one package, in the same form for every format. */
export type Entry = Readonly<{
  name: string;
  /** The first part of the name, if the file has a field of its own for it. */
  group?: string;
  version: string;
  address: string | null;
  source: Readonly<{ name: string; version: string | null }> | null;
  /** Where the file says the package can be downloaded. Some tools write its home page here. */
  places: readonly string[];
  /** False for files, operating systems and the like, which nobody expects to be checked. */
  isPackage: boolean;
  /** True if the file itself says so. */
  isInternal?: boolean;
}>;
export type Ignored = Readonly<{ name: string; reason: string }>;
export type Origin = Readonly<{ isFromSyft: boolean; publicMirrors: readonly string[] }>;

type Address = Readonly<{
  type: string;
  namespace: string;
  name: string;
  version: string;
  qualifiers: Readonly<Record<string, string>>;
}>;

function parse(address: string): Address | null {
  try {
    const { type, namespace, name, version, qualifiers } = PackageURL.fromString(address);
    return {
      type: type ?? "",
      namespace: namespace ?? "",
      name: name ?? "",
      version: version ?? "",
      qualifiers: Object.fromEntries(Object.entries(qualifiers ?? {}).map(([key, value]) => [key, String(value)])),
    };
  } catch {
    return null;
  }
}

/** Syft writes "alpine-3.18.5", Trivy "debian-12.4" for Debian but only "3.18.5" for Alpine. */
function releaseOf({ namespace, qualifiers }: Address): string | null {
  const distro = (qualifiers.distro ?? "").toLowerCase();
  const full = /^\d/.test(distro) ? `${namespace.toLowerCase()}-${distro}` : distro;
  const [release] = /^debian-\d+(?=$|\.)|^ubuntu-\d+\.\d+(?=$|\.)|^alpine-\d+\.\d+(?=$|\.)/.exec(full) ?? [null];
  return release;
}

/** Trivy moves the first part of a version such as "1:4.13" into its own field. */
function versionOf({ type, name, version, qualifiers }: Address, entry: Entry): string {
  const stated = (version || entry.version).trim();
  if (type === "deb" && qualifiers.epoch && stated !== "" && !stated.includes(":")) return `${qualifiers.epoch}:${stated}`;
  // OSV finds different results for "go1.20.0" and "1.20.0", and only the second is right.
  return type === "golang" && name === "stdlib" ? stated.replace(/^go(?=\d)/, "") : stated;
}

function nameOf({ type, namespace, name }: Address, entry: Entry): string {
  if (LINUX_TYPES.includes(type)) return name;
  const full = namespace === "" ? name : `${namespace}${type === "maven" ? ":" : "/"}${name}`;
  if (!CASE_SENSITIVE_TYPES.includes(type)) return full;
  const spellings = [entry.name, `${entry.group}/${entry.name}`];
  return spellings.find((spelling) => spelling.toLowerCase() === full.toLowerCase()) ?? full;
}

function sourceOf(address: Address, version: string, { source }: Entry, isFromSyft: boolean) {
  if (!LINUX_TYPES.includes(address.type)) return { sourceName: null, sourceVersion: null };
  const [upstream, upstreamVersion] = (address.qualifiers.upstream ?? "").split("@");
  if (upstream) return { sourceName: upstream, sourceVersion: upstreamVersion || version };
  if (source) return { sourceName: source.name, sourceVersion: source.version || version };
  // Syft leaves out the source package if it has the same name.
  return isFromSyft ? { sourceName: address.name, sourceVersion: version } : { sourceName: null, sourceVersion: null };
}

function isUsable({ type, name, version, sourceName, sourceVersion }: Component): boolean {
  const names = [name, sourceName ?? ""];
  const versions = [version, sourceVersion ?? ""];
  const isTooLong =
    type.length > MAX_TYPE_LENGTH ||
    names.some((text) => text.length > MAX_NAME_LENGTH) ||
    versions.some((text) => text.length > MAX_VERSION_LENGTH);
  // Such texts are not cut or cleaned: the result would be another package, about which nothing is known.
  if (isTooLong) return false;
  return !names.some((text) => /\s/.test(text) || hasInvisible(text)) && [...names, ...versions].every((text) => printable(text) === text);
}

/** Turns an entry into a component. Null if its address is missing or cannot be used. */
export function componentOf(entry: Entry, origin: Origin): Component | null {
  if (entry.address === null) return null;
  const address = parse(entry.address);
  if (!address) return null;
  const { repository_url, download_url, vcs_url } = address.qualifiers;
  const version = versionOf(address, entry);
  const component = {
    type: address.type,
    name: nameOf(address, entry),
    version,
    release: LINUX_TYPES.includes(address.type) ? releaseOf(address) : null,
    ...sourceOf(address, version, entry, origin.isFromSyft),
    isInternal:
      entry.isInternal === true ||
      [repository_url, download_url].some(
        (place) => place !== undefined && !isPublic(address.type, place, origin.publicMirrors),
      ) ||
      (vcs_url !== undefined && !isPublicCode(vcs_url, origin.publicMirrors)) ||
      entry.places.some((place) => isInternalPlace(address.type, place, origin.publicMirrors)),
  };
  return isUsable(component) ? component : null;
}

function placeOf({ type, name, release }: Component): Readonly<{ namespace: string | null; name: string }> {
  if (LINUX_TYPES.includes(type)) return { namespace: release?.split("-")[0] ?? null, name };
  const end = name.lastIndexOf(type === "maven" ? ":" : "/");
  return end < 0 ? { namespace: null, name } : { namespace: name.slice(0, end), name: name.slice(end + 1) };
}

/** The address of a component for other tools, or nothing if its kind does not allow one. */
export function addressOf(component: Component): string | null {
  const { type, version, release, sourceName, sourceVersion } = component;
  const { namespace, name } = placeOf(component);
  const upstream = sourceName && (sourceVersion && sourceVersion !== version ? `${sourceName}@${sourceVersion}` : sourceName);
  const qualifiers = { ...(release && { distro: release }), ...(upstream && { upstream }) };
  try {
    return new PackageURL(type, namespace, name, version || null, qualifiers, null).toString();
  } catch {
    return null;
  }
}
