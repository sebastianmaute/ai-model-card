import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { ValidationFailed } from "@/domain/errors";
import { componentKey, componentListHash, type Component } from "@/domain/vulnerabilities/component";
import { previewOf } from "@/sbom/preview";
import { componentByHand } from "@/sbom/by-hand";
import { addressOf } from "@/sbom/package-url";
import { readSbom } from "@/sbom/read";
import { withinLimit } from "../speed";

const sample = (name: string): Uint8Array => readFileSync(`tests/samples/sbom/${name}.json`);
const bytesOf = (value: unknown): Uint8Array => Buffer.from(typeof value === "string" ? value : JSON.stringify(value));
const cyclonedx = (components: unknown, metadata?: unknown) => ({ bomFormat: "CycloneDX", specVersion: "1.6", metadata, components });
const bySyft = { tools: { components: [{ name: "syft" }] } };
const read = (value: unknown, mirrors: string[] = []) => readSbom(bytesOf(value), mirrors);
const one = (purl: string, mirrors?: string[], more: object = {}) =>
  read(cyclonedx([{ name: "x", ...more, purl }]), mirrors).components[0];

const component = (over: Partial<Component>): Component => ({
  type: "pypi",
  name: "torch",
  version: "2.5.0",
  release: null,
  sourceName: null,
  sourceVersion: null,
  isInternal: false,
  ...over,
});
const libssl = component({
  type: "deb",
  name: "libssl3",
  version: "3.0.11-1~deb12u2",
  release: "debian-12",
  sourceName: "openssl",
  sourceVersion: "3.0.11-1~deb12u2",
});
const libcrypto = component({
  type: "apk",
  name: "libcrypto3",
  version: "3.1.4-r5",
  release: "alpine-3.18",
  sourceName: "openssl",
  sourceVersion: "3.1.4-r5",
});

function refusal(value: unknown): string {
  try {
    read(value);
  } catch (error) {
    if (error instanceof ValidationFailed) return error.fields.file;
    throw error;
  }
  return "accepted";
}

describe("Syft and Trivy files, both formats", () => {
  test("CycloneDX from Syft", () => {
    const { components, ignored } = readSbom(sample("syft-cyclonedx"), []);
    const deb = { type: "deb", release: "debian-12" };
    expect(components).toEqual([
      libssl,
      component({ ...deb, name: "bash", version: "5.2.15-2+b2", sourceName: "bash", sourceVersion: "5.2.15-2" }),
      component({ ...deb, name: "apt", version: "2.6.1", sourceName: "apt", sourceVersion: "2.6.1" }),
      component({}),
    ]);
    expect(ignored).toEqual([
      { name: "example/serving", reason: "The described product itself" },
      { name: "debian", reason: "Not a package" },
    ]);
  });

  test("CycloneDX from Trivy", () => {
    expect(readSbom(sample("trivy-cyclonedx"), []).components).toEqual([
      libssl,
      component({
        type: "deb",
        name: "login",
        version: "1:4.13+dfsg1-1+b1",
        release: "debian-12",
        sourceName: "shadow",
        sourceVersion: "1:4.13+dfsg1-1",
      }),
      component({ type: "golang", name: "github.com/Masterminds/goutils", version: "v1.1.0" }),
    ]);
  });

  test("SPDX from both, without the product itself", () => {
    const syft = readSbom(sample("syft-spdx"), []);
    expect(syft.components).toEqual([libssl, libcrypto]);
    expect(syft.ignored).toEqual([{ name: "example/serving", reason: "The described product itself" }]);
    expect(readSbom(sample("trivy-spdx"), []).components).toEqual([libssl, libcrypto]);
  });
});

test("only in files from Syft does a missing source package mean the same name", () => {
  const entry = { name: "apt", purl: "pkg:deb/debian/apt@2.6.1?distro=debian-12" };
  expect(read(cyclonedx([entry], bySyft)).components[0]).toMatchObject({ sourceName: "apt", sourceVersion: "2.6.1" });
  expect(read(cyclonedx([entry], { tools: [{ name: "syft" }] })).components[0].sourceName).toBe("apt");
  expect(read(cyclonedx([entry])).components[0]).toMatchObject({ sourceName: null, sourceVersion: null });
  const mergedTools = { tools: { components: [{ name: "syft" }, { name: "cyclonedx-cli" }] } };
  expect(read(cyclonedx([entry], mergedTools)).components[0].sourceName).toBeNull();
});

test("names are written as in their ecosystem", () => {
  expect(one("pkg:npm/%40angular/core@12.0.0").name).toBe("@angular/core");
  expect(one("pkg:maven/org.x/lib@1").name).toBe("org.x:lib");
  expect(one("pkg:golang/golang.org/x/net@v0.7.0").name).toBe("golang.org/x/net");
  expect(one("pkg:composer/Symfony/Http-Kernel@v4.4.0").name).toBe("symfony/http-kernel");
  expect(one("pkg:pypi/Python_Multipart@0.0.5").name).toBe("python-multipart");
  expect(one("pkg:golang/stdlib@go1.20.0").version).toBe("1.20.0");
  expect(one("pkg:pypi/torch", [], { version: "2.5.0" }).version).toBe("2.5.0");
  expect(one("pkg:pypi/torch").version).toBe("");
  // OSV tells "Haraka" and "haraka" apart, and only knows the first one.
  expect(one("pkg:npm/Haraka@2.8.0", [], { name: "Haraka" }).name).toBe("Haraka");
  expect(one("pkg:npm/haraka@2.8.0", [], { name: "Haraka" }).name).toBe("Haraka");
  expect(componentByHand({ type: "npm", name: "Haraka", version: "2.8.0" }).name).toBe("Haraka");
  // Some tools write the first part of the name into a field of its own.
  expect(one("pkg:golang/github.com/burntsushi/toml@v1.0.0", [], { group: "github.com/BurntSushi", name: "toml" }).name).toBe(
    "github.com/BurntSushi/toml",
  );
  expect(one("pkg:golang/github.com/x/toml@v1.0.0", [], { group: "github.com/BurntSushi", name: "toml" }).name).toBe("github.com/x/toml");
});

test("packages from other repositories are internal, unless it is a known public mirror", () => {
  const purl = "pkg:pypi/x@1?repository_url=https://nexus.corp/public/pypi";
  expect(one(purl).isInternal).toBe(true);
  expect(one(purl, ["nexus.corp"]).isInternal).toBe(false);
  expect(one(purl, ["https://nexus.corp/public/"]).isInternal).toBe(false);
  expect(one(purl, ["https://nexus.corp/pub"]).isInternal).toBe(true);
  expect(one("pkg:pypi/x@1?repository_url=https://nexus.corp/public/../private", ["nexus.corp/public"]).isInternal).toBe(true);
  expect(one("pkg:npm/x@1?download_url=https://registry.npmjs.org/x.tgz").isInternal).toBe(false);
  expect(one("pkg:npm/x@1?download_url=https://nexus.corp/x.tgz").isInternal).toBe(true);
  expect(one("pkg:npm/x@1?repository_url=pypi.org").isInternal).toBe(true);
  expect(one("pkg:pypi/x@1?repository_url=:::").isInternal).toBe(true);
  expect(one("pkg:pypi/x@1").isInternal).toBe(false);
});

test("packages that cannot be looked up stay in the list, but are never sent", () => {
  const content = read(
    cyclonedx([
      { name: "own-library" },
      { name: "bad\u0007name", purl: "nonsense" },
      { name: "long", purl: `pkg:npm/${"a".repeat(301)}@1` },
      { name: "odd", purl: "pkg:npm/a%07b@1" },
      { name: "spaces", purl: "pkg:npm/a%20b@1" },
      { purl: "pkg:npm/%zz@1" },
      "text",
    ]),
  );
  const names = ["own-library", "bad name", "long", "odd", "spaces", "(no name)"];
  expect(content.components).toEqual(names.map((name) => component({ type: "", name, version: "" })));
  expect(content.ignored).toEqual([{ name: "(no name)", reason: "Not a package" }]);
  expect(previewOf(content, [])).toMatchObject({ sent: [], skipped: [{ reason: "address", count: 6, names }] });
});

test("entries that are not packages do not count as unchecked packages", () => {
  const trivyFile = { type: "application", name: "requirements.txt", properties: [{ name: "aquasecurity:trivy:Class", value: "lang-pkgs" }] };
  const others = ["operating-system", "file", "container", "data", "machine-learning-model"].map((type) => ({ type, name: type }));
  const inCycloneDx = read(cyclonedx([trivyFile, ...others, { type: "application", name: "nginx" }]));
  expect(inCycloneDx.components.map(({ name }) => name)).toEqual(["nginx"]);
  expect(inCycloneDx.ignored).toHaveLength(6);

  const creationInfo = { creators: ["Tool: trivy-0.58.0"] };
  const packages = [
    { SPDXID: "SPDXRef-OperatingSystem-1", name: "debian", primaryPackagePurpose: "OPERATING-SYSTEM" },
    { SPDXID: "SPDXRef-Application-1", name: "requirements.txt", primaryPackagePurpose: "APPLICATION" },
    { SPDXID: "SPDXRef-Package-1", name: "vllm", versionInfo: "0.6.0" },
  ];
  const inSpdx = read({ spdxVersion: "SPDX-2.3", creationInfo, packages });
  expect(inSpdx.components).toEqual([component({ type: "", name: "vllm", version: "0.6.0" })]);
  expect(inSpdx.ignored).toHaveLength(2);
});

test.each([
  ["https://nexus.corp/repository/pypi/x.whl", true],
  ["https://artifacts.example.com/artifactory/pypi/x.whl", true],
  ["http://nexus:8081/x.whl", true],
  ["http://10.0.0.5/x.whl", true],
  ["file:///builds/x.whl", true],
  ["https://pkgs.dev.azure.com/acme/_packaging/feed/pypi/x", true],
  ["https://npm.pkg.github.com/download/@acme/x", true],
  ["https://acme-1.d.codeartifact.eu-central-1.amazonaws.com/pypi/x", true],
  ["https://acme.jfrog.io/acme/api/pypi/x", true],
  ["https://europe-python.pkg.dev/acme/x", true],
  ["https://gitlab.acme.com/api/v4/projects/7/packages/pypi/x", true],
  ["https://gitlab.com/api/v4/projects/7/packages/pypi/x", true],
  ["https://nexus.acme.com/content/groups/pypi/x", true],
  ["https://pypi.acme.com/x-1.0.tar.gz", true],
  ["https://pypi.acme.com/x-1.0-py3-none-any.whl#sha256=ab", true],
  ["git+ssh://git@git.acme.internal/x", true],
  // Nobody writes a home page like this.
  ["ssh://git@git.acme-corp.com/team/x.git", true],
  ["git+ssh://git@git.acme-corp.com/team/x.git", true],
  ["git@git.acme-corp.com:team/x.git", true],
  ["scm:git:ssh://git@git.acme-corp.com/team/x.git", true],
  // npm writes the short form with a scheme in front, which is not a valid address.
  ["git+ssh://git@git.acme-corp.com:team/x.git", true],
  ["ssh://git@git.acme-corp.com:team/x.git#v1", true],
  ["ssh://git.acme-corp.com:team/x.git", true],
  ["git+ssh://git@git.acme-corp.com:7team/x.git", true],
  ["ssh://git@git.acme-corp.com:2222/team/x.git", true],
  ["scm:git:ssh://git@git.acme-corp.com:team/x.git", true],
  ["git+git@git.acme-corp.com:team/x.git", true],
  ["hg+ssh://hg@code.acme-corp.com/x", true],
  ["svn+ssh://code.acme-corp.com/x", true],
  ["hg+ssh://hg@code.acme-corp.com:team/x", true],
  ["git+file:///srv/x", true],
  ["link:../x", true],
  ["scm:git:file:///srv/x", true],
  ["scm:git:../x", true],
  ["workspace:packages/x", true],
  // Many public packages name their own Git server like this in their description.
  ["git+https://git.example.org/x/x.git", false],
  ["ssh://git@bad host/x.git", true],
  ["\\\\server\\share\\x.whl", true],
  ["C:\\builds\\x.whl", true],
  ["/home/ci/x.whl", true],
  ["../x.tgz", true],
  ["~/x.tgz", true],
  ["git+ssh://git@github.com/x/x.git", false],
  ["git@github.com:x/x.git", false],
  ["git+ssh://git@github.com:x/x.git", false],
  ["ssh://git@github.com:22/x/x.git", false],
  ["www.example.com", false],
  ["https://download.pytorch.org/whl/cu121/x-1.0-cp312-cp312-linux_x86_64.whl", false],
  ["https://github.com/x/x/archive/v1.tar.gz", false],
  ["https://files.pythonhosted.org/x.whl", false],
  // Syft writes the home page of a package here.
  ["https://pytorch.org/", false],
  ["git+https://github.com/x/x", false],
  ["NOASSERTION", false],
  ["NONE", false],
])("a download address inside the own network makes a package internal: %s", (address, isInternal) => {
  const inCycloneDx = one("pkg:pypi/x@1", [], { externalReferences: [{ type: "distribution", url: address }] });
  expect(inCycloneDx.isInternal).toBe(isInternal);
  const externalRefs = [{ referenceType: "purl", referenceLocator: "pkg:pypi/x@1" }];
  const inSpdx = read({ spdxVersion: "SPDX-2.3", packages: [{ name: "x", downloadLocation: address, externalRefs }] });
  expect(inSpdx.components[0].isInternal).toBe(isInternal);
});

test("a mirror that only passes on public packages is not internal here either", () => {
  const more = { externalReferences: [{ type: "distribution", url: "https://nexus.corp/repository/pypi/x.whl" }] };
  expect(one("pkg:pypi/x@1", ["https://nexus.corp/repository/pypi"], more).isInternal).toBe(false);
});

test("source code from anywhere but the large public hosts makes a package internal", () => {
  expect(one("pkg:pypi/x@1?vcs_url=git%2Bhttps://git.example.com/x").isInternal).toBe(true);
  expect(one("pkg:pypi/x@1?vcs_url=git%2Bhttps://github.com/x/x%40abc").isInternal).toBe(false);
});

test("nested components are found, and equal ones kept once", () => {
  const nested = cyclonedx([
    { name: "app", components: [{ name: "a", purl: "pkg:npm/a@1", components: [{ name: "b", purl: "pkg:npm/b@1" }] }] },
    { name: "a", purl: "pkg:npm/a@1?repository_url=https://nexus.corp" },
  ]);
  const { components } = read(nested);
  expect(components.map((c) => [c.name, c.isInternal])).toEqual([
    ["app", false],
    ["a", true],
    ["b", false],
  ]);
});

test("files in other encodings are read", () => {
  const json = JSON.stringify(cyclonedx([{ name: "x", purl: "pkg:npm/x@1" }]));
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(json, "utf16le")]);
  const utf8 = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(json)]);
  expect(readSbom(utf16, []).components).toHaveLength(1);
  expect(readSbom(utf8, []).components).toHaveLength(1);
});

test("other files are refused with the reason", () => {
  const many = Array.from({ length: 5_001 }, (_, i) => ({ name: `p${i}`, purl: `pkg:npm/p${i}@1` }));
  expect(refusal("<?xml version='1.0'?><bom/>")).toBe("This is an XML file. Create it as JSON instead.");
  expect(refusal("torch==2.5.0")).toBe("This file is not JSON, or it is damaged.");
  expect(refusal([1])).toBe("This is neither a CycloneDX nor an SPDX file.");
  expect(refusal(null)).toBe("This is neither a CycloneDX nor an SPDX file.");
  expect(refusal({ bomFormat: "CycloneDX" })).toBe("This CycloneDX file lists no components.");
  expect(refusal({ spdxVersion: "SPDX-2.3" })).toBe("This SPDX file lists no packages.");
  expect(refusal({ "@context": "https://spdx.org/rdf/3.0.1/spdx-context.jsonld", "@graph": [] })).toBe(
    "SPDX 3 files cannot be read. Create an SPDX 2.3 or CycloneDX file instead.",
  );
  expect(refusal(cyclonedx(many))).toBe("This file lists more than 5,000 packages.");
  expect(refusal(cyclonedx(many.slice(1)))).toBe("accepted");
  expect(refusal(" ".repeat(5_000_001))).toBe("This file is larger than 5 MB.");
});

describe("hostile files", () => {
  const quickly = (value: unknown) => {
    const bytes = bytesOf(value);
    const start = performance.now();
    const result = readSbom(bytes, []);
    expect(performance.now() - start).toBeLessThan(withinLimit(2_000));
    return result;
  };

  test("100,000 nested components", () => {
    const text = `{"bomFormat":"CycloneDX","components":${'[{"components":'.repeat(100_000)}[]${"}]".repeat(100_000)}}`;
    expect(quickly(text).components).toEqual([]);
  });

  test("5,000 copies", () => {
    const copies = Array.from({ length: 5_000 }, () => ({ name: "a", purl: "pkg:npm/a@1" }));
    expect(quickly(cyclonedx(copies)).components).toHaveLength(1);
  });

  test("an address with 100,000 slashes", () => {
    const url = `https://nexus.example.com/${"/".repeat(100_000)}a`;
    const entry = { name: "a", purl: "pkg:npm/a@1", externalReferences: [{ type: "distribution", url }] };
    expect(quickly(cyclonedx([entry])).components).toHaveLength(1);
  });

  test("wrong types in every field", () => {
    for (const odd of [null, 1, "x", [], {}, [null], [[]], true]) {
      const entry = { name: odd, version: odd, purl: odd, properties: odd, components: odd };
      // A readable name without a usable address is a package that nobody can check.
      const listed = odd === "x" ? [{ type: "", name: "x" }] : [];
      expect(quickly(cyclonedx([entry], odd)).components).toMatchObject(listed);
      const good = { ...entry, purl: "pkg:deb/debian/a@1", properties: [{ name: "aquasecurity:trivy:SrcName", value: odd }] };
      expect(quickly(cyclonedx([good], { tools: odd })).components).toHaveLength(1);
      const spdx = { name: odd, versionInfo: odd, sourceInfo: odd, externalRefs: odd, SPDXID: odd };
      const document = { spdxVersion: "SPDX-2.3", packages: [spdx, odd], creationInfo: odd, relationships: odd, documentDescribes: odd };
      expect(quickly(document).components).toMatchObject(listed);
    }
  });
});

describe("hash", () => {
  const list = [component({}), libssl];

  test("does not depend on the order", () => {
    expect(componentListHash(list)).toBe(componentListHash([libssl, component({})]));
  });

  test("changes with every field", () => {
    const changes: Partial<Component>[] = [
      { type: "npm" },
      { name: "torch2" },
      { version: "2" },
      { release: "debian-12" },
      { sourceName: "a" },
      { sourceVersion: "1" },
      { isInternal: true },
    ];
    const hashes = changes.map((change) => componentListHash([component(change), libssl]));
    expect(new Set([componentListHash(list), componentListHash([libssl]), ...hashes]).size).toBe(changes.length + 2);
  });

  test("the key depends on type, name, version and release only", () => {
    expect(componentKey(component({ isInternal: true, sourceName: "a" }))).toBe(componentKey(component({})));
    expect(componentKey(component({ release: "debian-12" }))).not.toBe(componentKey(component({})));
  });
});

test("the preview says what is sent, what is not checked, and why", () => {
  const content = readSbom(sample("syft-cyclonedx"), []);
  const internal = component({ name: "our-tools" });
  const rpm = component({ type: "rpm", name: "glibc" });
  const libcryptoToo = { ...libssl, name: "libcrypto3" };
  expect(previewOf({ ...content, components: [...content.components, libcryptoToo, internal, rpm] }, ["our-*"])).toEqual({
    total: 7,
    sent: [
      "Debian:12: apt 2.6.1",
      "Debian:12: bash 5.2.15-2",
      "Debian:12: openssl 3.0.11-1~deb12u2",
      "PyPI: torch 2.5.0",
    ],
    skipped: [
      { reason: "type", count: 1, names: ["glibc"] },
      { reason: "internal", count: 1, names: ["our-tools"] },
    ],
    ignored: {
      count: 2,
      examples: [
        { name: "example/serving", reason: "The described product itself" },
        { name: "debian", reason: "Not a package" },
      ],
    },
  });
});

test("the preview stays small for files with very many unusable entries", () => {
  const ignored = Array.from({ length: 100_000 }, () => ({ name: "x", reason: "Not a package" }));
  const { count, examples } = previewOf({ components: [], ignored }, []).ignored;
  expect([count, examples.length]).toEqual([100_000, 100]);
});

describe("by hand", () => {
  const refusals = (type: string, name: string, version: string) => {
    try {
      componentByHand({ type, name, version });
    } catch (error) {
      if (error instanceof ValidationFailed) return Object.keys(error.fields);
      throw error;
    }
    return [];
  };

  test("names are normalised like in files", () => {
    const named = (type: string, name: string) => componentByHand({ type, name, version: " 1.0 " });
    expect(named("pypi", " Python_Multipart ")).toEqual(component({ name: "python-multipart", version: "1.0" }));
    expect(named("npm", "@angular/core").name).toBe("@angular/core");
    expect(named("maven", "org.x:lib").name).toBe("org.x:lib");
    expect(named("golang", "github.com/Masterminds/goutils").name).toBe("github.com/Masterminds/goutils");
    expect(named("composer", "Symfony/Http-Kernel").name).toBe("symfony/http-kernel");
  });

  test("what cannot be looked up is refused", () => {
    expect(refusals("rpm", "glibc", "1")).toEqual(["type"]);
    expect(refusals("pypi", " ", "1")).toEqual(["name"]);
    expect(refusals("pypi", "torch 2.5", "1")).toEqual(["name"]);
    expect(refusals("maven", "lib", "1")).toEqual(["name"]);
    expect(refusals("composer", "kernel", "1")).toEqual(["name"]);
    expect(refusals("pypi", "torch", "latest")).toEqual(["version"]);
    expect(refusals("pypi", "a".repeat(301), "1")).toEqual(["name"]);
  });
});

test.each<Partial<Component>>([
  { name: "torch" },
  { type: "npm", name: "@angular/core", version: "17.0.0" },
  { type: "npm", name: "left-pad", version: "1.3.0" },
  { type: "maven", name: "org.apache.logging.log4j:log4j-core", version: "2.14.1" },
  { type: "golang", name: "github.com/gin-gonic/gin", version: "v1.9.0" },
  { type: "composer", name: "symfony/http-kernel", version: "v6.0.0" },
  { type: "cargo", name: "serde", version: "1.0.0+x y" },
  { type: "deb", name: "libssl3", version: "1:3.0.11-1~deb12u2", release: "debian-12", sourceName: "openssl", sourceVersion: "3.0.11" },
  { type: "apk", name: "musl", version: "1.2.4-r2", release: "alpine-3.18", sourceName: "musl", sourceVersion: "1.2.4-r2" },
])("the exported address leads to the same component: %j", (over) => {
  const original = component(over);
  expect(one(addressOf(original)!, undefined, { name: original.name })).toEqual(original);
});

test("a kind that cannot have an address gets none", () => expect(addressOf(component({ type: "x y" }))).toBeNull());

test("a reference to source code inside the own network makes a package internal", () => {
  const isInternal = (url: string) => one("pkg:npm/x@1", [], { externalReferences: [{ type: "vcs", url }] }).isInternal;
  expect(isInternal("git+ssh://git@git.acme.internal/x")).toBe(true);
  expect(isInternal("git@git.acme.internal:team/x.git")).toBe(true);
  expect(isInternal("https://github.com/x/x.git")).toBe(false);
  expect(isInternal("git@github.com:x/x.git")).toBe(false);
});

test("only Trivy uses these IDs for files, so packages of other tools stay in the list", () => {
  const packages = [{ SPDXID: "SPDXRef-Application-vllm", name: "vllm", versionInfo: "0.6.0" }];
  const { components } = read({ spdxVersion: "SPDX-2.3", creationInfo: { creators: ["Tool: other-1"] }, packages });
  expect(components).toEqual([component({ type: "", name: "vllm", version: "0.6.0" })]);
});

test("packages inside the described product are listed", () => {
  const metadata = { component: { type: "application", name: "app", components: [{ name: "torch", purl: "pkg:pypi/torch@2.5.0" }] } };
  const { components, ignored } = read(cyclonedx([], metadata));
  expect(components).toEqual([component({})]);
  expect(ignored).toEqual([{ name: "app", reason: "The described product itself" }]);
});

test("a package that an export of this app marks as internal is internal here too", () => {
  const marked = (value: string) => ({ properties: [{ name: "model-card-registry:internal", value }] });
  expect(one("pkg:pypi/our-tools@1.0", [], marked("true")).isInternal).toBe(true);
  expect(one("pkg:pypi/our-tools@1.0", [], marked("false")).isInternal).toBe(false);
  expect(read(cyclonedx([{ name: "our-tools", version: "1.0", ...marked("true") }])).components[0].isInternal).toBe(true);
});

test("the preview shows both spellings if both are sent", () => {
  const components = [component({ type: "npm", name: "Haraka", version: "2.8.0" })];
  expect(previewOf({ components, ignored: [] }, []).sent).toEqual(["npm: Haraka 2.8.0", "npm: haraka 2.8.0"]);
});

test("a package name with invisible characters is never looked up as another package", () => {
  for (const hidden of ["\u200b", "\u200d", "\u2060", "\ufeff", "\u00ad", "\u3164"]) {
    const name = `tor${hidden}ch`;
    const purl = `pkg:pypi/tor${encodeURIComponent(hidden)}ch@2.5.0`;
    expect(() => componentByHand({ type: "pypi", name, version: "2.5.0" })).toThrow(ValidationFailed);
    const { components } = read(cyclonedx([{ name, version: "2.5.0", purl }]));
    expect(previewOf({ components, ignored: [] }, [])).toMatchObject({ sent: [], skipped: [{ reason: "address", count: 1 }] });
    // Lists that were saved before this was refused.
    expect(previewOf({ components: [component({ name }), { ...libssl, sourceName: name }], ignored: [] }, [])).toMatchObject({
      sent: [],
      skipped: [{ reason: "address", count: 2 }],
    });
  }
});
