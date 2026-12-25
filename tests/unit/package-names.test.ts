import { expect, test } from "vitest";
import type { Component } from "@/domain/vulnerabilities/component";
import { lookupOf } from "@/domain/vulnerabilities/lookup";
import { componentByHand } from "@/sbom/by-hand";

const component = (type: string, name: string): Component => ({
  type,
  name,
  version: "1.0",
  release: null,
  sourceName: null,
  sourceVersion: null,
  isInternal: false,
});

test.each([
  ["pypi", "uvicorn[standard]"],
  ["pypi", "torch;python_version>3"],
  ["pypi", "-torch"],
  ["npm", "../x"],
  ["npm", "a?b=c"],
  ["npm", "a%2fb"],
  ["npm", "scope/x"],
  ["npm", "@scope/x/y"],
  ["maven", "org.x:lib:jar"],
  ["maven", "lib"],
  ["golang", "https://github.com/x/y"],
  // How Go writes "Azure" in the addresses of its download servers.
  ["golang", "github.com/!azure/x"],
  ["cargo", "serde[derive]"],
  ["cargo", "a/b"],
  ["nuget", "A,B"],
  ["gem", "a b"],
  ["composer", "vendor"],
  ["composer", "a/b/c"],
  ["pub", "a-b"],
  ["hex", "org/x"],
])("nobody asks about a name that cannot exist, and it counts as not checked: %s %s", (type, name) => {
  expect(lookupOf(component(type, name), [])).toEqual({ skipped: "address" });
});

test("the same for the source package of a Linux package", () => {
  const linux = { ...component("deb", "libssl3"), release: "debian-12", sourceName: "openssl[x]", sourceVersion: "3.0" };
  expect(lookupOf(linux, [])).toEqual({ skipped: "address" });
});

test.each([
  ["pypi", "zope.interface"],
  ["pypi", "Typing_Extensions"],
  ["pypi", "q"],
  ["npm", "@angular/core"],
  ["npm", "JSONStream"],
  ["npm", "lodash.merge"],
  ["npm", "@types/node"],
  ["maven", "org.apache.logging.log4j:log4j-core"],
  ["maven", "com.typesafe.akka:akka-actor_2.13"],
  ["golang", "github.com/Azure/azure-sdk-for-go"],
  ["golang", "gopkg.in/yaml.v3"],
  ["golang", "git.sr.ht/~sbinet/gg"],
  ["golang", "stdlib"],
  ["cargo", "serde_json"],
  ["nuget", "Newtonsoft.Json"],
  ["nuget", "Cafe\u0301.Tools"],
  ["gem", "net-http2"],
  ["composer", "symfony/http-kernel"],
  ["pub", "flutter_svg"],
  ["hex", "phoenix_live_view"],
])("real names are looked up: %s %s", (type, name) => {
  expect(lookupOf(component(type, name), [])).toMatchObject({ lookup: { name } });
});

test("by hand, such names are refused with a hint", () => {
  const add = (type: string, name: string) => () => componentByHand({ type, name, version: "1.0" });
  expect(add("pypi", "uvicorn[standard]")).toThrow(
    expect.objectContaining({ fields: { name: 'Leave out the part in brackets: "uvicorn".' } }),
  );
  expect(add("npm", "../x")).toThrow(expect.objectContaining({ fields: { name: "This is not a valid package name." } }));
  expect(add("pypi", "uvicorn")().name).toBe("uvicorn");
});
