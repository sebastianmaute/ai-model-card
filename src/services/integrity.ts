import { asc, gt } from "drizzle-orm";
import type { Db, DbOrTx } from "@/db/client";
import { historyEntries } from "@/db/schema";
import { GENESIS_HASH, contentHash, findBreaks } from "@/domain/chain";
import { PermissionDenied } from "@/domain/errors";
import type { Actor } from "@/domain/lifecycle";
import { differences, stateAfter, type VersionState } from "@/domain/version-state";
import { checkAnchors, readAnchors } from "./anchors";
import { contentOf } from "./history";
import { listVersions, type VersionDetail } from "./registry";
import { recordOf } from "./snapshot";

/** Entries can be large, so they are read in parts. */
const BATCH_SIZE = 200;

export type IntegrityReport = Readonly<{ entries: number; headHash: string; problems: readonly string[] }>;

function compare(version: VersionDetail, expected: VersionState | undefined): string | null {
  if (!expected) return `Version ${version.id} has no history.`;
  const wrong = differences(recordOf(version), expected);
  return wrong.length > 0 ? `Version ${version.id} does not match its history: ${wrong.join(", ")}.` : null;
}

async function checkVersions(
  db: DbOrTx,
  states: ReadonlyMap<string, VersionState>,
  batchSize: number,
): Promise<string[]> {
  const problems: string[] = [];
  let afterId: string | null = null;
  for (;;) {
    const versions: VersionDetail[] = await listVersions(db, afterId, batchSize);
    problems.push(...versions.flatMap((version) => compare(version, states.get(version.id)) ?? []));
    if (versions.length < batchSize) return problems;
    afterId = versions[versions.length - 1].id;
  }
}

/** Recalculates the whole chain, and compares every version and outside proof with it. */
export async function verifyHistory(db: Db, batchSize = BATCH_SIZE): Promise<IntegrityReport> {
  return db.transaction(
    async (tx) => {
      const states = new Map<string, VersionState>();
      const problems: string[] = [];
      const anchors = await readAnchors(tx);
      const anchored = new Set(anchors.map((anchor) => anchor.seq));
      const anchoredHashes = new Map<number, string>();
      let position = { seq: 0, hash: GENESIS_HASH };
      let entries = 0;
      for (;;) {
        const batch = await tx
          .select()
          .from(historyEntries)
          .where(gt(historyEntries.seq, position.seq))
          .orderBy(asc(historyEntries.seq))
          .limit(batchSize);
        const links = batch.map((entry) => ({ ...entry, contentHash: contentHash(contentOf(entry)) }));
        problems.push(...findBreaks(links, position));
        for (const entry of batch) {
          if (anchored.has(entry.seq)) anchoredHashes.set(entry.seq, entry.hash);
          if (entry.versionId) {
            states.set(entry.versionId, stateAfter(states.get(entry.versionId), contentOf(entry)));
          }
        }
        entries += batch.length;
        position = links.at(-1) ?? position;
        if (batch.length < batchSize) break;
      }
      problems.push(...(await checkVersions(tx, states, batchSize)), ...(await checkAnchors(anchors, anchoredHashes)));
      return { entries, headHash: position.hash, problems };
    },
    // One unchanging view of the data, although others keep working.
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export async function integrityReport(db: Db, actor: Actor): Promise<IntegrityReport> {
  if (actor.role !== "admin" && actor.role !== "approver") throw new PermissionDenied();
  return verifyHistory(db);
}
