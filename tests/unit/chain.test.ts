import { expect, test } from "vitest";
import { GENESIS_HASH, contentHash, findBreaks, linkHash, type ChainLink, type EntryContent } from "@/domain/chain";

const content = (over: Partial<EntryContent> = {}): EntryContent => ({
  id: "3f2b8a52-6f0f-4b6e-9a51-0c3f6c2f7a10",
  action: "approve",
  actorId: "a",
  modelId: "m",
  versionId: "v",
  subjectUserId: null,
  at: "2027-01-10T09:30:00.000Z",
  reason: null,
  conditions: "internal",
  snapshot: { b: 1, a: { d: [1, 2], c: null } },
  ...over,
});

test("hash does not depend on key order", () => {
  const reordered = Object.fromEntries(Object.entries(content()).toReversed()) as unknown as EntryContent;
  expect(contentHash({ ...reordered, snapshot: { a: { c: null, d: [1, 2] }, b: 1 } })).toBe(contentHash(content()));
  expect(contentHash(content())).toMatch(/^[0-9a-f]{64}$/);
});

test("hash changes with every value", () => {
  const changes = (Object.keys(content()) as (keyof EntryContent)[]).map((key) => contentHash(content({ [key]: "x" })));
  changes.push(contentHash(content({ snapshot: { b: 1, a: { d: [2, 1], c: null } } })));
  expect(new Set([contentHash(content()), ...changes]).size).toBe(changes.length + 1);
});

function chain(length: number): ChainLink[] {
  let prevHash = GENESIS_HASH;
  return Array.from({ length }, (_, index) => {
    const own = contentHash(content({ reason: String(index) }));
    const link = { seq: index + 1, contentHash: own, prevHash, hash: linkHash(prevHash, own) };
    prevHash = link.hash;
    return link;
  });
}
const START = { seq: 0, hash: GENESIS_HASH };

test("an intact chain has no breaks", () => {
  expect(findBreaks(chain(5), START)).toEqual([]);
  expect(findBreaks(chain(5).slice(2), chain(5)[1])).toEqual([]);
});

test("breaks are named", () => {
  const links = chain(5);
  expect(findBreaks(links.toSpliced(2, 1), START)).toEqual(["Entry 3 is missing."]);
  expect(findBreaks(links.toSpliced(1, 3), START)).toEqual(["Entries 2 to 4 are missing."]);
  expect(findBreaks(links.with(2, { ...links[2], contentHash: links[0].contentHash }), START)).toEqual([
    "Entry 3 was changed after it was written.",
  ]);
  const replaced = { ...links[2], prevHash: links[0].hash, hash: linkHash(links[0].hash, links[2].contentHash) };
  expect(findBreaks(links.with(2, replaced), START)).toEqual([
    "Entry 3 does not continue the entry before it.",
    "Entry 4 does not continue the entry before it.",
  ]);
});
