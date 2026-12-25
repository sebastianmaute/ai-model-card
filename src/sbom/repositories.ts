/** Where each ecosystem publishes its packages. Everything else could be private. */
const PUBLIC_HOSTS: Readonly<Record<string, readonly string[]>> = {
  pypi: ["pypi.org", "files.pythonhosted.org", "pypi.python.org", "download.pytorch.org"],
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
/** Services where companies keep their own packages. */
const COMPANY_REGISTRIES =
  /(?:^|\.)(?:pkg\.github\.com|pkgs\.dev\.azure\.com|pkgs\.visualstudio\.com|codeartifact\.[a-z0-9-]+\.amazonaws\.com|jfrog\.io|pkg\.dev|fury\.io|myget\.org|cloudsmith\.io|repsy\.io)$/;
/** How the addresses of Nexus, Artifactory and the package registry of GitLab look. */
const REPOSITORY_PATH = /^\/(?:artifactory|nexus|repository|content\/(?:groups|repositories)|api\/v4\/(?:projects|groups)\/.+\/packages)\//i;
/** A file to install, and not a home page. */
const PACKAGE_FILE = /\.(?:tgz|tar\.(?:gz|bz2|xz)|zip|whl|egg|jar|war|aar|pom|crate|nupkg|gem|deb|apk)$/i;
/** The short form of SSH addresses: "git@host:path" */
const SHORT_SSH = /^(?:git\+)?[\w.-]+@([\w.-]+):(?!\/\/)/;
/** The same with a scheme in front, as npm writes it: "git+ssh://git@host:path". A number is a port and not a path. */
const SHORT_SSH_WITH_SCHEME = /^((?:[a-z]+\+)?ssh:\/\/(?:[^@/]*@)?[\w.-]+):(?!\d+(?:\/|$))\/?/i;

/** Maven writes the kind of the repository in front: "scm:git:ssh://host/path" */
const SCM_PREFIX = /^scm:[a-z]+:/i;
/** Home pages never look like this, so the package comes from a repository with a login. */
const SSH = /^(?:[a-z]+\+)?ssh:\/\//i;
/** Files, and other folders of the same project. */
const LOCAL_SCHEME = /^(?:(?:[a-z]+\+)?file|link|portal|workspace):/i;
/** File shares, drives and folders. */
const LOCAL_PATH = /^(?:\\\\|\/|~\/|\.{1,2}[\\/]|[a-z]:[\\/])/i;

type Place = Readonly<{ host: string; path: string }>;

/** Reads "https://host/path" and "host/path". Null if it is neither. */
export function placeOf(address: string): Place | null {
  const url = URL.parse(address.includes("://") ? address : `https://${address}`);
  if (!url || url.host === "") return null;
  // Begins only at the first of several slashes. Otherwise a long row of them takes hours.
  return { host: url.host, path: url.pathname.replace(/(?<!\/)\/+$/, "") };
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
 * For download and source code addresses. Tools also write home pages there, so an unknown host proves nothing.
 * Only what is clearly inside a private network, a company's own repository, reached by SSH or a package file elsewhere counts.
 */
export function isInternalPlace(type: string, stated: string, publicMirrors: readonly string[]): boolean {
  const named = stated.replace(SCM_PREFIX, "");
  if (LOCAL_SCHEME.test(named) || LOCAL_PATH.test(named)) return true;
  const address = named.replace(SHORT_SSH, "ssh://$1/").replace(SHORT_SSH_WITH_SCHEME, "$1/");
  if (!address.includes("://")) return false;
  const place = placeOf(address);
  // An SSH address that cannot be read counts as private, to be safe.
  if (!place) return SSH.test(address);
  if (isPublic(type, address, publicMirrors)) return false;
  const host = place.host.replace(/:\d+$/, "").toLowerCase();
  return (
    !host.includes(".") ||
    [IP_ADDRESS, INTERNAL_ENDING, COMPANY_REGISTRIES].some((pattern) => pattern.test(host)) ||
    REPOSITORY_PATH.test(`${place.path}/`) ||
    ((SSH.test(address) || PACKAGE_FILE.test(place.path)) && !PUBLIC_CODE_HOSTS.includes(host))
  );
}
