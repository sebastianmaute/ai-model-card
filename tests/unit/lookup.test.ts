import { describe, expect, test } from "vitest";
import type { Component } from "@/domain/vulnerabilities/component";
import { lookupKey, lookupOf, spellingsOf } from "@/domain/vulnerabilities/lookup";
import { withinLimit } from "../speed";

const component = (over: Partial<Component> = {}): Component => ({
  type: "pypi",
  name: "torch",
  version: "2.5.0",
  release: null,
  sourceName: null,
  sourceVersion: null,
  isInternal: false,
  ...over,
});
const linux = (type: string, release: string | null, over: Partial<Component> = {}) =>
  component({ type, name: "libssl3", version: "2", release, sourceName: "openssl", sourceVersion: "3.0.11-1", ...over });

test.each([
  ["pypi", "PyPI"],
  ["npm", "npm"],
  ["maven", "Maven", "org.x:lib"],
  ["golang", "Go"],
  ["cargo", "crates.io"],
  ["nuget", "NuGet"],
  ["gem", "RubyGems"],
  ["composer", "Packagist", "vendor/lib"],
  ["pub", "Pub"],
  ["hex", "Hex"],
])("%s is looked up as %s", (type, ecosystem, name = "torch") => {
  expect(lookupOf(component({ type, name }), [])).toEqual({ lookup: { ecosystem, name, version: "2.5.0" } });
});

test.each([
  ["deb", "debian-12", "Debian:12"],
  ["deb", "ubuntu-22.04", "Ubuntu:22.04:LTS"],
  ["deb", "ubuntu-24.04", "Ubuntu:24.04:LTS"],
  ["deb", "ubuntu-23.10", "Ubuntu:23.10"],
  ["deb", "ubuntu-23.04", "Ubuntu:23.04"],
  ["apk", "alpine-3.18", "Alpine:v3.18"],
])("%s of %s is looked up as %s, by its source package", (type, release, ecosystem) => {
  expect(lookupOf(linux(type, release), [])).toEqual({ lookup: { ecosystem, name: "openssl", version: "3.0.11-1" } });
});

describe("skipped", () => {
  test.each([
    ["type", component({ type: "rpm" })],
    ["type", component({ type: "constructor" })],
    ["version", component({ version: "" })],
    ["version", linux("deb", "debian-12", { sourceVersion: "" })],
    ["source_package", linux("deb", "debian-12", { sourceName: null, sourceVersion: null })],
    ["release", linux("deb", null)],
    ["release", linux("apk", "debian-12")],
    ["internal", component({ isInternal: true })],
    ["internal", component({ isInternal: true, type: "rpm", version: "" })],
  ])("%s", (skipped, one) => expect(lookupOf(one, [])).toEqual({ skipped }));

  test.each(["latest", "^4.17.0", ">=1", "4.x", "4.X.1", "2.x-dev", "8.0.x-dev", "2.x+1", "*", "(devel)", "1,2", "1 2", "dev-main", "file:../x", "1.0;", "1.+", "1+", "1.2.+"])(
    "version %s is not exact",
    (version) => expect(lookupOf(component({ version }), [])).toEqual({ skipped: "version" }),
  );

  test.each(["1", "v1.2.3", "2.0.0+cu118", "1!2.0", "1:4.13+dfsg1-1", "3.0.11-1~deb12u2", "1.2.3-rc.1", "3.1.4-r5", "2.0_1"])(
    "version %s is exact",
    (version) => expect(lookupOf(component({ version }), [])).toHaveProperty("lookup"),
  );
});

describe("private packages", () => {
  test("several stars match in order, and quickly even for hostile names", () => {
    const isPrivateNpm = (name: string, pattern: string) => "skipped" in lookupOf(component({ type: "npm", name }), [pattern]);
    expect(isPrivateNpm("our-secret-ui-kit", "our-*-ui-*")).toBe(true);
    expect(isPrivateNpm("our-ui", "our-*-ui")).toBe(false);
    expect(isPrivateNpm("aba", "ab*ba")).toBe(false);
    expect(isPrivateNpm("a-c-b", "*b*c*")).toBe(false);
    expect(isPrivateNpm("abcb", "*b")).toBe(true);
    expect(isPrivateNpm("anything", "**")).toBe(true);
    const start = performance.now();
    expect(isPrivateNpm("a".repeat(300), "*a*a*a*b")).toBe(false);
    expect(performance.now() - start).toBeLessThan(withinLimit(500));
  });

  const isPrivate = (one: Partial<Component>, ...patterns: string[]) => "skipped" in lookupOf(component(one), patterns);

  test("patterns", () => {
    expect(isPrivate({ type: "npm", name: "@our-company/ui" }, "@our-company/*")).toBe(true);
    expect(isPrivate({ type: "npm", name: "@our-company/ui" }, "@OUR-Company/*")).toBe(true);
    expect(isPrivate({ type: "npm", name: "@other/our-company" }, "x", "@our-company/*")).toBe(false);
    expect(isPrivate({ name: "axb" }, "a.b")).toBe(false);
    // The same accent, once as part of the letter and once as a sign of its own.
    expect(isPrivate({ type: "nuget", name: "Cafe\u0301.Tools" }, "Caf\u00e9.*")).toBe(true);
    expect(isPrivate({ type: "nuget", name: "Caf\u00e9.Tools" }, "Cafe\u0301.*")).toBe(true);
    // Letters whose capital has another length, or is a letter of its own.
    expect(isPrivate({ type: "nuget", name: "STRA\u1e9eE.Core" }, "Stra\u00dfe.*")).toBe(true);
    expect(isPrivate({ type: "nuget", name: "\u01f0.Core" }, "J\u030c.*")).toBe(true);
    expect(isPrivate({ type: "nuget", name: "\u03bf\u03c2.Core" }, "\u039f\u03a3.*")).toBe(true);
    expect(isPrivate({ name: "torch-x" }, "torch")).toBe(false);
    expect(isPrivate({ type: "maven", name: "com.corp.app:lib" }, "com.corp*")).toBe(true);
  });

  test("PyPI does not distinguish dashes, dots and underscores", () => {
    expect(isPrivate({ name: "our-company-tools" }, "our_company.*")).toBe(true);
    expect(isPrivate({ type: "npm", name: "our-company-tools" }, "our_company-*")).toBe(false);
  });

  test("for Linux packages, their own name and the source package count", () => {
    expect(lookupOf(linux("deb", "debian-12"), ["openssl"])).toEqual({ skipped: "internal" });
    expect(lookupOf(linux("deb", "debian-12"), ["libssl*"])).toEqual({ skipped: "internal" });
  });
});

test("the key distinguishes every part", () => {
  const lookup = { ecosystem: "PyPI", name: "a", version: "1" };
  const keys = [lookup, { ...lookup, ecosystem: "npm" }, { ...lookup, name: "b" }, { ...lookup, version: "2" }].map(lookupKey);
  expect(new Set(keys).size).toBe(4);
});

test("local versions of PyPI are looked up as the version that they were built from", () => {
  // OSV finds 25 advisories for torch 2.6.0, but only 22 for 2.6.0+cu124.
  const versionOf = (one: Partial<Component>) => lookupOf(component(one), []);
  expect(versionOf({ version: "2.6.0+cu124" })).toMatchObject({ lookup: { version: "2.6.0" } });
  expect(versionOf({ type: "npm", version: "1.0.0+build" })).toMatchObject({ lookup: { version: "1.0.0+build" } });
});

test("only where a source tells them apart, the lower-case spelling is asked for too", () => {
  const namesFor = (ecosystem: string, name: string) => spellingsOf({ ecosystem, name, version: "1" }).map((lookup) => lookup.name);
  for (const ecosystem of ["npm", "Go", "RubyGems"]) expect(namesFor(ecosystem, "Rack")).toEqual(["Rack", "rack"]);
  expect(namesFor("npm", "rack")).toEqual(["rack"]);
  expect(namesFor("NuGet", "Rack")).toEqual(["Rack"]);
});
