import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { ValidationFailed } from "@/domain/errors";
import { componentKey, componentListHash, type Component } from "@/domain/vulnerabilities/component";
import { previewOf } from "@/sbom/preview";
import { componentByHand } from "@/sbom/by-hand";
import { addressOf } from "@/sbom/package-url";
import { readSbom } from "@/sbom/read";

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
    expect(ignored).toEqual([{ name: "debian", reason: "No package address" }]);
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

test("entries that cannot be used are listed with their name", () => {
  const { components, ignored } = read(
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
  expect(components).toEqual([]);
  expect(ignored).toEqual([
    { name: "own-library", reason: "No package address" },
    { name: "bad name", reason: "Unreadable package address" },
    { name: "long", reason: "Name or version too long" },
    { name: "odd", reason: "Name or version with unusual characters" },
    { name: "spaces", reason: "Name or version with unusual characters" },
    { name: "(no name)", reason: "Unreadable package address" },
    { name: "(no name)", reason: "No package address" },
  ]);
});

test("nested components are found, and equal ones kept once", () => {
  const nested = cyclonedx([
    { name: "app", components: [{ name: "a", purl: "pkg:npm/a@1", components: [{ name: "b", purl: "pkg:npm/b@1" }] }] },
    { name: "a", purl: "pkg:npm/a@1?repository_url=https://nexus.corp" },
  ]);
  const { components, ignored } = read(nested);
  expect(ignored).toEqual([{ name: "app", reason: "No package address" }]);
  expect(components.map((c) => [c.name, c.isInternal])).toEqual([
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
    expect(performance.now() - start).toBeLessThan(2_000);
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

  test("wrong types in every field", () => {
    for (const odd of [null, 1, "x", [], {}, [null], [[]], true]) {
      const entry = { name: odd, version: odd, purl: odd, properties: odd, components: odd };
      expect(quickly(cyclonedx([entry], odd)).components).toEqual([]);
      const good = { ...entry, purl: "pkg:deb/debian/a@1", properties: [{ name: "aquasecurity:trivy:SrcName", value: odd }] };
      expect(quickly(cyclonedx([good], { tools: odd })).components).toHaveLength(1);
      const spdx = { name: odd, versionInfo: odd, sourceInfo: odd, externalRefs: odd, SPDXID: odd };
      const document = { spdxVersion: "SPDX-2.3", packages: [spdx, odd], creationInfo: odd, relationships: odd, documentDescribes: odd };
      expect(quickly(document).components).toEqual([]);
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
    ignored: { count: 1, examples: [{ name: "debian", reason: "No package address" }] },
  });
});

test("the preview stays small for files with very many unusable entries", () => {
  const ignored = Array.from({ length: 100_000 }, () => ({ name: "x", reason: "No package address" }));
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
