import { asc, gt } from "drizzle-orm";
import type { Db, DbOrTx } from "@/db/client";
import { historyEntries, type CardSnapshot, type HistoryAction } from "@/db/schema";
import { GENESIS_HASH, canonicalJson, contentHash, findBreaks, sha256 } from "@/domain/chain";
import { PermissionDenied } from "@/domain/errors";
import type { Actor, StoredStatus } from "@/domain/lifecycle";
import { checkAnchors, readAnchors } from "./anchors";
import { contentOf } from "./history";
import { listVersions, type VersionDetail } from "./registry";
import { snapshotOf } from "./snapshot";

/** Entries can be large, so they are read in parts. */
const BATCH_SIZE = 200;

export type IntegrityReport = Readonly<{ entries: number; headHash: string; problems: readonly string[] }>;

type Entry = typeof historyEntries.$inferSelect;

/** What the history says about a version. */
type VersionState = Readonly<{
  status: StoredStatus;
  submitter: string | null;
  /** A hash of the last snapshot. Empty while it is a draft, because drafts change freely. */
  card: string | null;
  approver: string | null;
  approvalTime: string | null;
  expiryDate: string | null;
  conditions: string | null;
}>;

const NEW_VERSION: VersionState = {
  status: "draft",
  submitter: null,
  card: null,
  approver: null,
  approvalTime: null,
  expiryDate: null,
  conditions: null,
};

const FIELD_NAMES: Readonly<Record<keyof VersionState, string>> = {
  status: "status",
  submitter: "submitter",
  card: "card",
  approver: "approver",
  approvalTime: "approval time",
  expiryDate: "expiry date",
  conditions: "conditions",
};

const STATUS_AFTER: Readonly<Partial<Record<HistoryAction, StoredStatus>>> = {
  create: "draft",
  submit: "in_review",
  withdraw: "draft",
  approve: "approved",
  reject: "rejected",
  reopen: "draft",
  retire: "retired",
};

const cardHash = (snapshot: CardSnapshot): string => sha256(canonicalJson(snapshot));

function stateAfter(state: VersionState, entry: Entry): VersionState {
  const status = STATUS_AFTER[entry.action] ?? state.status;
  const moved = { ...state, status, card: status === "draft" ? null : state.card };
  if (entry.action !== "submit" && entry.action !== "approve") return moved;

  // Entries about versions only ever hold card snapshots.
  const { approval, ...card } = entry.snapshot as CardSnapshot;
  if (entry.action === "submit") return { ...moved, submitter: entry.actorId, card: cardHash(card) };
  return {
    ...moved,
    card: cardHash(card),
    approver: entry.actorId,
    approvalTime: approval?.approvedAt ?? null,
    expiryDate: approval?.expiresOn ?? null,
    conditions: entry.conditions,
  };
}

const storedState = (version: VersionDetail): VersionState => ({
  status: version.status,
  submitter: version.submitterId,
  card: version.status === "draft" ? null : cardHash(snapshotOf(version)),
  approver: version.approverId,
  approvalTime: version.approvedAt?.toISOString() ?? null,
  expiryDate: version.expiresOn,
  conditions: version.conditions,
});

function compare(version: VersionDetail, expected: VersionState | undefined): string | null {
  if (!expected) return `Version ${version.id} has no history.`;
  const stored = storedState(version);
  const differences = (Object.keys(FIELD_NAMES) as (keyof VersionState)[])
    .filter((key) => stored[key] !== expected[key])
    .map((key) => FIELD_NAMES[key]);
  return differences.length > 0
    ? `Version ${version.id} does not match its history: ${differences.join(", ")}.`
    : null;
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
            states.set(entry.versionId, stateAfter(states.get(entry.versionId) ?? NEW_VERSION, entry));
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
