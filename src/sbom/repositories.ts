/** Where each ecosystem publishes its packages. Everything else could be private. */
const PUBLIC_HOSTS: Readonly<Record<string, readonly string[]>> = {
  pypi: ["pypi.org", "files.pythonhosted.org", "pypi.python.org"],
  npm: ["registry.npmjs.org", "registry.yarnpkg.com", "www.npmjs.com"],
  maven: ["repo.maven.apache.org", "repo1.maven.org", "central.sonatype.com"],
  golang: ["proxy.golang.org", "pkg.go.dev"],
  cargo: ["crates.io", "static.crates.io", "index.crates.io"],
  nuget: ["nuget.org", "www.nuget.org", "api.nuget.org"],
  gem: ["rubygems.org", "index.rubygems.org"],
  composer: ["packagist.org", "repo.packagist.org"],
  pub: ["pub.dev", "pub.dartlang.org"],
  hex: ["hex.pm", "repo.hex.pm"],
  deb: ["deb.debian.org", "security.debian.org", "archive.ubuntu.com", "security.ubuntu.com", "ports.ubuntu.com"],
  apk: ["dl-cdn.alpinelinux.org"],
};

/** Anyone can read most code here, so a package from there is not internal just because of that. */
const PUBLIC_CODE_HOSTS = ["github.com", "gitlab.com", "bitbucket.org", "codeberg.org"];

const INTERNAL_ENDING = /\.(?:corp|home|internal|intra|intranet|lan|local|localhost|private|test)$/;
const IP_ADDRESS = /^(?:[\d.]+|\[.*\])$/;
/** How the addresses of Nexus and Artifactory look, which companies use for their own packages. */
const REPOSITORY_PATH = /^\/(?:artifactory|nexus|repository)\//i;

type Place = Readonly<{ host: string; path: string }>;

/** Reads "https://host/path" and "host/path". Null if it is neither. */
export function placeOf(address: string): Place | null {
  const url = URL.parse(address.includes("://") ? address : `https://${address}`);
  if (!url || url.host === "") return null;
  return { host: url.host, path: url.pathname.replace(/\/+$/, "") };
}

function isInside(place: Place, mirror: Place): boolean {
  return place.host === mirror.host && (place.path === mirror.path || place.path.startsWith(`${mirror.path}/`));
}

/** An address that cannot be read counts as private, to be safe. */
export function isPublic(type: string, address: string, publicMirrors: readonly string[]): boolean {
  const place = placeOf(address);
  if (!place) return false;
  const hosts = Object.hasOwn(PUBLIC_HOSTS, type) ? PUBLIC_HOSTS[type] : [];
  return hosts.includes(place.host) || publicMirrors.some((mirror) => {
    const known = placeOf(mirror);
    return known !== null && isInside(place, known);
  });
}

/** For addresses of source code, such as "git+https://github.com/x/y". */
export function isPublicCode(address: string, publicMirrors: readonly string[]): boolean {
  const place = placeOf(address.replace(/^git\+/, ""));
  return place !== null && (PUBLIC_CODE_HOSTS.includes(place.host) || isPublic("", address.replace(/^git\+/, ""), publicMirrors));
}

/**
 * For download addresses. Tools also write home pages there, so an unknown host proves nothing.
 * Only what is clearly inside a private network, or a company's own repository, counts.
 */
export function isInternalPlace(type: string, address: string, publicMirrors: readonly string[]): boolean {
  if (/^file:/i.test(address)) return true;
  if (!address.includes("://")) return false;
  const place = placeOf(address);
  if (!place || isPublic(type, address, publicMirrors)) return false;
  const host = place.host.replace(/:\d+$/, "").toLowerCase();
  return !host.includes(".") || IP_ADDRESS.test(host) || INTERNAL_ENDING.test(host) || REPOSITORY_PATH.test(`${place.path}/`);
}
