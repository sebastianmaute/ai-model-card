import { expect, test } from "vitest";
import { parseRegistryParams, registryHref } from "@/lib/registry-params";
import { defaultFilter } from "@/domain/registry-filter";

test("invalid parameters fall back to defaults", () => {
  expect(parseRegistryParams({ status: "nonsense", page: "-1" })).toEqual(defaultFilter);
  expect(parseRegistryParams({ risk: "x", findings: "all", origin: "toString", page: "1.5" })).toEqual(defaultFilter);
  expect(parseRegistryParams({ page: "999999999999999999999" })).toEqual(defaultFilter);
  expect(parseRegistryParams({})).toEqual(defaultFilter);
});

test("valid parameters are read", () =>
  expect(
    parseRegistryParams({ text: " mail ", status: "expired", risk: "high", origin: "third_party", findings: "affected", page: "3" }),
  ).toEqual({ text: "mail", status: "expired", risk: "high", origin: "third_party", findings: "affected", page: 3 }));

test("of repeated parameters, the first counts", () =>
  expect(parseRegistryParams({ status: ["all", "draft"] }).status).toBe("all"));

test("null characters and very long texts cannot reach the database", () => {
  expect(parseRegistryParams({ text: "a\u0000b" }).text).toBe("ab");
  expect(parseRegistryParams({ text: "x".repeat(5000) }).text).toHaveLength(200);
});

test("links contain only what differs from the defaults", () => {
  expect(registryHref(defaultFilter)).toBe("/");
  const filter = { ...defaultFilter, text: "a&b", status: "all", page: 2 } as const;
  const href = registryHref(filter);
  expect(href).toBe("/?text=a%26b&status=all&page=2");
  expect(parseRegistryParams(Object.fromEntries(new URL(href, "http://x").searchParams))).toEqual(filter);
});
