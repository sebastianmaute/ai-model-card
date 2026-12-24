import { createHash } from "node:crypto";

/** The part of a history entry that its hash protects. Times are ISO text. */
export type EntryContent = Readonly<{
  /** Random, so nobody can find out the content by hashing guesses. */
  id: string;
  action: string;
  actorId: string | null;
  modelId: string | null;
  versionId: string | null;
  subjectUserId: string | null;
  at: string;
  reason: string | null;
  conditions: string | null;
  snapshot: unknown;
}>;

export type ChainLink = Readonly<{ seq: number; contentHash: string; prevHash: string; hash: string }>;
export type ChainPosition = Readonly<{ seq: number; hash: string }>;

/** What the first entry continues. */
export const GENESIS_HASH = "0".repeat(64);

export const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

/** JSON with sorted keys and no spaces, so that equal values always give the same text. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  const fields = Object.entries(value)
    .filter(([, field]) => field !== undefined)
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, field]) => `${JSON.stringify(key)}:${canonicalJson(field)}`);
  return `{${fields.join(",")}}`;
}

export const contentHash = (content: EntryContent): string => sha256(canonicalJson(content));

/** Depends on everything before it, so no earlier entry can change without changing this hash. */
export const linkHash = (prevHash: string, ownContentHash: string): string => sha256(`${prevHash}${ownContentHash}`);

function breakBetween(before: ChainPosition, link: ChainLink): string | null {
  const firstMissing = before.seq + 1;
  if (link.seq > firstMissing) {
    const lastMissing = link.seq - 1;
    return firstMissing === lastMissing
      ? `Entry ${firstMissing} is missing.`
      : `Entries ${firstMissing} to ${lastMissing} are missing.`;
  }
  if (link.prevHash !== before.hash) return `Entry ${link.seq} does not continue the entry before it.`;
  if (link.hash !== linkHash(link.prevHash, link.contentHash)) {
    return `Entry ${link.seq} was changed after it was written.`;
  }
  return null;
}

/** Checks links in order. Each `contentHash` must have been calculated from the content itself. */
export function findBreaks(links: readonly ChainLink[], start: ChainPosition): readonly string[] {
  return links.flatMap((link, index) => breakBetween(index === 0 ? start : links[index - 1], link) ?? []);
}
