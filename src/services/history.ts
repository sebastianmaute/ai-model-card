import { randomUUID } from "node:crypto";
import { desc, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { historyEntries } from "@/db/schema";
import { GENESIS_HASH, contentHash, linkHash, type EntryContent } from "@/domain/chain";

type StoredEntry = typeof historyEntries.$inferSelect;
type Generated = "id" | "at" | "seq" | "prevHash" | "hash";
export type NewHistoryEntry = Readonly<Omit<typeof historyEntries.$inferInsert, Generated>>;

/** Identifies the lock that lets only one transaction at a time add to the history. */
const HISTORY_LOCK = 4_207_001;

export function contentOf(entry: Omit<StoredEntry, "seq" | "prevHash" | "hash">): EntryContent {
  return {
    id: entry.id,
    action: entry.action,
    actorId: entry.actorId,
    modelId: entry.modelId,
    versionId: entry.versionId,
    subjectUserId: entry.subjectUserId,
    at: entry.at.toISOString(),
    reason: entry.reason,
    conditions: entry.conditions,
    snapshot: entry.snapshot,
  };
}

/**
 * Takes a transaction, so that a change and its history entry are saved together.
 * Must be the last statement of it: everyone else who writes history waits until it ends.
 */
export async function record(tx: Tx, entry: NewHistoryEntry): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${HISTORY_LOCK})`);
  const [last] = await tx
    .select({ seq: historyEntries.seq, hash: historyEntries.hash })
    .from(historyEntries)
    .orderBy(desc(historyEntries.seq))
    .limit(1);
  const complete = {
    id: randomUUID(),
    at: new Date(),
    action: entry.action,
    actorId: entry.actorId ?? null,
    modelId: entry.modelId ?? null,
    versionId: entry.versionId ?? null,
    subjectUserId: entry.subjectUserId ?? null,
    reason: entry.reason ?? null,
    conditions: entry.conditions ?? null,
    snapshot: entry.snapshot ?? null,
  };
  const prevHash = last?.hash ?? GENESIS_HASH;
  const hash = linkHash(prevHash, contentHash(contentOf(complete)));
  await tx.insert(historyEntries).values({ ...complete, seq: (last?.seq ?? 0) + 1, prevHash, hash });
}
