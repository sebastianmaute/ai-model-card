import type { Tx } from "@/db/client";
import { historyEntries } from "@/db/schema";

export type NewHistoryEntry = Readonly<Omit<typeof historyEntries.$inferInsert, "id" | "at">>;

/** Takes a transaction, so that a change and its history entry are saved together. */
export async function record(tx: Tx, entry: NewHistoryEntry): Promise<void> {
  await tx.insert(historyEntries).values({ ...entry, at: new Date() });
}
