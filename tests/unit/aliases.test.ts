import { expect, test } from "vitest";
import { groupByAlias, mainIdOf } from "@/sources/aliases";

const groups = (...list: [id: string, aliases?: string[], upstream?: string[]][]) =>
  groupByAlias(list.map(([id, aliases = [], upstream = []]) => ({ id, aliases, upstream }))).map((group) =>
    group.map(({ id }) => id),
  );

test("advisories that name each other become one", () =>
  expect(groups(["GHSA-1", ["CVE-1"]], ["PYSEC-1", ["CVE-1", "GHSA-1"]], ["GHSA-2", ["CVE-2"]])).toEqual([
    ["GHSA-1", "PYSEC-1"],
    ["GHSA-2"],
  ]));

test("also through a third one, in every order", () => {
  const chain: [string, string[]][] = [["A", ["B"]], ["C", ["B"]], ["D", ["C"]], ["X", ["Y"]]];
  expect(groups(...chain)).toEqual([["A", "C", "D"], ["X"]]);
  expect(groups(["A", ["1"]], ["B", ["2"]], ["C", ["1", "2"]])).toEqual([["A", "B", "C"]]);
});

test("Linux advisories name their CVE as upstream", () =>
  expect(groups(["DEBIAN-CVE-1", [], ["CVE-1"]], ["GHSA-1", ["CVE-1"]])).toEqual([["DEBIAN-CVE-1", "GHSA-1"]]));

test("collections of several vulnerabilities do not join them", () => {
  const single: [string, string[], string[]][] = [["DEBIAN-CVE-1", [], ["CVE-1"]], ["DEBIAN-CVE-2", [], ["CVE-2"]]];
  expect(groups(...single, ["DSA-1", [], ["CVE-1", "CVE-2"]])).toEqual([["DEBIAN-CVE-1"], ["DEBIAN-CVE-2"]]);
  expect(groups(...single, ["DSA-1", [], ["CVE-1", "CVE-3"]])).toEqual([["DEBIAN-CVE-1"], ["DEBIAN-CVE-2"], ["DSA-1"]]);
});

test("the CVE number is the name, if there is one", () => {
  expect(mainIdOf(["PYSEC-1", "GHSA-1", "CVE-2024-10", "CVE-2024-9"])).toBe("CVE-2024-10");
  expect(mainIdOf(["PYSEC-1", "GHSA-1"])).toBe("GHSA-1");
  expect(mainIdOf(["GHSA-1", "MAL-1"])).toBe("GHSA-1");
});
