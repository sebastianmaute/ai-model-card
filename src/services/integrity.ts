import { asc, gt } from "drizzle-orm";
import type { Db, DbOrTx } from "@/db/client";
import { historyEntries } from "@/db/schema";
import { GENESIS_HASH, contentHash, findBreaks, type ChainPosition } from "@/domain/chain";
import { PermissionDenied } from "@/domain/errors";
import type { Actor } from "@/domain/lifecycle";
import { differences, stateAfter, type VersionState } from "@/domain/version-state";
import { checkAnchors, readAnchors, type AnchoredEntry } from "./anchors";
import { listHashes } from "./component-rows";
import { contentOf } from "./history";
import { listVersions, type VersionDetail } from "./registry";
import { recordOf } from "./snapshot";

/** Entries can be large, so they are read in parts. */
const BATCH_SIZE = 200;

export type IntegrityReport = Readonly<{ entries: number; headHash: string; problems: readonly string[] }>;

type Options = Readonly<{
  batchSize?: number;
  /** Fingerprints of the only certificates that timestamps may have. Empty if any may. */
  timestampSigners?: readonly string[];
  /** The newest entry from earlier output of a command, kept where nobody can change it. */
  saved?: ChainPosition;
}>;

function compare(version: VersionDetail, expected: VersionState | undefined, listHash: string | null): string[] {
  if (!expected) return [`Version ${version.id} has no history.`];
  const isSameList = listHash === (version.components?.hash ?? null);
  const wrong = [...differences(recordOf(version), expected), ...(isSameList ? [] : ["component list"])];
  const { violations } = expected;
  return [
    ...(wrong.length > 0 ? [`Version ${version.id} does not match its history: ${wrong.join(", ")}.`] : []),
    ...(violations.length > 0 ? [`Version ${version.id} breaks the rules: ${violations.join("; ")}.`] : []),
  ];
}

function compareSaved({ seq, hash }: ChainPosition, current: string | undefined): string[] {
  if (current === undefined) return [`Entry ${seq} from the saved output is missing.`];
  return current === hash ? [] : [`Entry ${seq} is not the one from the saved output.`];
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
    const hashes = await listHashes(db, versions.map(({ id }) => id));
    problems.push(
      ...versions.flatMap((version) => compare(version, states.get(version.id), hashes.get(version.id) ?? null)),
    );
    if (versions.length < batchSize) return problems;
    afterId = versions[versions.length - 1].id;
  }
}

/** Recalculates the whole chain, and compares every version and outside proof with it. */
export async function verifyHistory(
  db: Db,
  { batchSize = BATCH_SIZE, timestampSigners = [], saved }: Options = {},
): Promise<IntegrityReport> {
  return db.transaction(
    async (tx) => {
      const states = new Map<string, VersionState>();
      const problems: string[] = [];
      const anchors = await readAnchors(tx);
      const wanted = new Set([...anchors.map((anchor) => anchor.seq), ...(saved ? [saved.seq] : [])]);
      const found = new Map<number, AnchoredEntry>();
      let newestTime = new Date(0);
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
          if (entry.at > newestTime) newestTime = entry.at;
          if (wanted.has(entry.seq)) found.set(entry.seq, { hash: entry.hash, newestTime });
          if (entry.versionId) {
            states.set(entry.versionId, stateAfter(states.get(entry.versionId), contentOf(entry)));
          }
        }
        entries += batch.length;
        position = links.at(-1) ?? position;
        if (batch.length < batchSize) break;
      }
      problems.push(
        ...(await checkVersions(tx, states, batchSize)),
        ...(await checkAnchors(anchors, found, timestampSigners)),
        ...(saved ? compareSaved(saved, found.get(saved.seq)?.hash) : []),
      );
      return { entries, headHash: position.hash, problems };
    },
    // One unchanging view of the data, although others keep working.
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export async function integrityReport(db: Db, actor: Actor, options: Options = {}): Promise<IntegrityReport> {
  if (actor.role !== "admin" && actor.role !== "approver") throw new PermissionDenied();
  return verifyHistory(db, options);
}
