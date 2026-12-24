import { expect, test } from "vitest";
import { cardHash } from "@/domain/version-state";
import { snapshotOf } from "@/services/snapshot";
import { sampleVersion } from "./export-samples";

/** Calculated before versions could have a component list. */
const HASH_BEFORE = "97c6a7d72b145cb5343bd2f62284ade5b4869e3b841116d36be00c2d211d2d65";

test("versions without a component list keep the hash they were approved with", () => {
  expect(cardHash(snapshotOf(sampleVersion()))).toBe(HASH_BEFORE);
});

test("a component list is part of the snapshot", () => {
  const components = { hash: "a".repeat(64), count: 3 };
  expect(snapshotOf(sampleVersion({ components })).components).toEqual(components);
});
