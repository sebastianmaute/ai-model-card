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
