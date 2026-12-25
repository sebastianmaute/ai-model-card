import { and, asc, desc, eq } from "drizzle-orm";
import { PUBLIC_CALENDARS, isPublicCalendar, readOts, requestOts, upgradeOts } from "@/anchors/opentimestamps";
import { ProofError } from "@/anchors/proof-error";
import { isCurrent, isTooEarly, readTimestamp, requestTimestamp } from "@/anchors/rfc3161";
import type { Db, DbOrTx } from "@/db/client";
import { historyAnchors, historyEntries, type AnchorMethod } from "@/db/schema";
import { PermissionDenied } from "@/domain/errors";
import type { Actor } from "@/domain/lifecycle";
import type { Env } from "@/lib/env";
import type { EffectiveSettings } from "./settings";

const OPENTIMESTAMPS = "OpenTimestamps";
const SHOWN_PROOFS = 100;
/** How long calendars can still add their block after another one did. The first block could be wrong. */
const MORE_BLOCKS_MS = 7 * 24 * 60 * 60 * 1000;

/** Fingerprints of the only certificates that timestamps may have, or `null` if any may. */
export type ExpectedSigners = readonly string[] | null;

export type AnchorSettings = Readonly<{
  timestampUrl: string | null;
  timestampSigners?: ExpectedSigners;
  blockchain: Readonly<{ calendars: readonly string[]; isTrusted: (calendar: string) => boolean }> | null;
}>;

export function anchorSettings({ timestampUrl, signers }: EffectiveSettings, env: Pick<Env, "BLOCKCHAIN_ANCHORING">): AnchorSettings {
  return {
    timestampUrl: timestampUrl.value,
    timestampSigners: signers.value,
    blockchain:
      env.BLOCKCHAIN_ANCHORING === "opentimestamps"
        ? { calendars: PUBLIC_CALENDARS, isTrusted: isPublicCalendar }
        : null,
  };
}

/** "current" means that the newest entry already had a proof. */
export type AnchorOutcome = "added" | "current" | "completed" | "failed";
export type AnchorResult = Readonly<{
  seq: number;
  method: AnchorMethod;
  provider: string;
  outcome: AnchorOutcome;
  reason?: string;
}>;

type Position = Readonly<{ seq: number; hash: string }>;
/** `newestTime` is the latest time of all entries, which is not always that of the last one. */
type Head = Position & Readonly<{ newestTime: Date }>;
type Service = Readonly<{ method: AnchorMethod; provider: string; request: (head: Head) => Promise<Buffer> }>;
type StoredAnchor = typeof historyAnchors.$inferSelect;

/** Refuses a timestamp with an unexpected certificate or a wrong time. Stored ones cannot be replaced. */
export async function requestFromSigner(
  url: string,
  content: string | Uint8Array,
  signers: ExpectedSigners,
): Promise<Buffer> {
  const proof = await requestTimestamp(url, content);
  const timestamp = await readTimestamp(proof, content);
  const { fingerprint } = timestamp;
  if (signers !== null && !signers.includes(fingerprint)) {
    throw new ProofError(`The timestamp was signed with an unexpected certificate: ${fingerprint}`);
  }
  if (!isCurrent(timestamp, new Date())) {
    throw new ProofError(`The clock of the timestamp service differs too much from ours. It says ${timestamp.at.toISOString()}.`);
  }
  return proof;
}

/** Such a proof would be reported as wrong forever, because stored ones cannot be replaced. */
function refuseFutureEntries({ newestTime }: Head): void {
  if (!isTooEarly(new Date(), newestTime)) return;
  throw new ProofError(
    `Some history entries are dated later than now, so the clock was probably wrong. No timestamp is possible until ${newestTime.toISOString()}.`,
  );
}

/** The clock of the service can differ from ours in the other direction. */
function refuseEarlyProof({ newestTime }: Head, provenAt: Date): void {
  if (!isTooEarly(provenAt, newestTime)) return;
  throw new ProofError(
    `The clock of the timestamp service is behind: it says ${provenAt.toISOString()}, but the newest history entry is from ${newestTime.toISOString()}. Try again later.`,
  );
}

function servicesOf({ timestampUrl, timestampSigners = null, blockchain }: AnchorSettings): Service[] {
  return [
    ...(timestampUrl
      ? [
          {
            method: "rfc3161" as const,
            provider: new URL(timestampUrl).hostname,
            request: async (head: Head) => {
              refuseFutureEntries(head);
              const proof = await requestFromSigner(timestampUrl, head.hash, timestampSigners);
              refuseEarlyProof(head, (await readTimestamp(proof, head.hash)).at);
              return proof;
            },
          },
        ]
      : []),
    ...(blockchain
      ? [
          {
            method: "opentimestamps" as const,
            provider: OPENTIMESTAMPS,
            request: ({ hash }: Head) => requestOts(hash, blockchain.calendars),
          },
        ]
      : []),
  ];
}

const proofBytes = (anchor: StoredAnchor): Buffer => Buffer.from(anchor.proof, "base64");

async function store(db: Db, { seq, hash }: Position, service: Omit<Service, "request">, proof: Buffer): Promise<void> {
  const { method, provider } = service;
  const values = { seq, hash, method, provider, proof: proof.toString("base64"), createdAt: new Date() };
  await db.insert(historyAnchors).values(values);
}

async function anchorWith(db: Db, head: Head, service: Service): Promise<AnchorResult> {
  const { method, provider } = service;
  const result = { seq: head.seq, method, provider };
  const existing = await db
    .select({ id: historyAnchors.id })
    .from(historyAnchors)
    .where(
      and(
        eq(historyAnchors.hash, head.hash),
        eq(historyAnchors.method, method),
        eq(historyAnchors.provider, provider),
      ),
    )
    .limit(1);
  if (existing.length > 0) return { ...result, outcome: "current" };
  try {
    await store(db, head, service, await service.request(head));
    return { ...result, outcome: "added" };
  } catch (error) {
    if (!(error instanceof ProofError)) throw error;
    return { ...result, outcome: "failed", reason: error.message };
  }
}

/** The newest blockchain proof of each entry. */
function latestPerEntry(anchors: readonly StoredAnchor[]): StoredAnchor[] {
  return [...new Map(anchors.map((anchor) => [anchor.seq, anchor])).values()];
}

/** Bitcoin needs some hours. Until then a proof is only a promise, so it is asked for again. */
async function completePending(
  db: Db,
  { isTrusted }: NonNullable<AnchorSettings["blockchain"]>,
): Promise<AnchorResult[]> {
  const stored = await db
    .select()
    .from(historyAnchors)
    .where(eq(historyAnchors.method, "opentimestamps"))
    .orderBy(asc(historyAnchors.seq), asc(historyAnchors.createdAt));
  // The first row of each entry comes last here, so its time stays.
  const requestedAt = new Map(stored.toReversed().map(({ seq, createdAt }) => [seq, createdAt.getTime()]));
  const isRecent = ({ seq }: StoredAnchor): boolean => Date.now() - (requestedAt.get(seq) ?? 0) < MORE_BLOCKS_MS;
  const results: AnchorResult[] = [];
  for (const anchor of latestPerEntry(stored)) {
    const { seq, hash, method, provider } = anchor;
    try {
      if (readOts(proofBytes(anchor), hash).blocks.length > 0 && !isRecent(anchor)) continue;
      const upgraded = await upgradeOts(proofBytes(anchor), hash, isTrusted);
      if (!upgraded) continue;
      await store(db, { seq, hash }, { method, provider }, upgraded);
      results.push({ seq, method, provider, outcome: "completed" });
    } catch (error) {
      if (!(error instanceof ProofError)) throw error;
      results.push({ seq, method, provider, outcome: "failed", reason: error.message });
    }
  }
  return results;
}

/** Gets proofs for the newest history entry, which covers all entries before it. */
export async function anchorHead(db: Db, settings: AnchorSettings): Promise<AnchorResult[]> {
  const services = servicesOf(settings);
  if (services.length === 0) return [];
  const [head] = await db
    .select({ seq: historyEntries.seq, hash: historyEntries.hash })
    .from(historyEntries)
    .orderBy(desc(historyEntries.seq))
    .limit(1);
  if (!head) return [];
  const [newest] = await db.select({ at: historyEntries.at }).from(historyEntries).orderBy(desc(historyEntries.at)).limit(1);
  const results = await Promise.all(services.map((service) => anchorWith(db, { ...head, newestTime: newest.at }, service)));
  const completed = settings.blockchain ? await completePending(db, settings.blockchain) : [];
  return [...results, ...completed];
}

/** Only "confirmed" is certain. The other states say what the reader still has to compare. */
export type ProofState = "confirmed" | "signerUnchecked" | "blockUnchecked" | "unexpected" | "pending" | "damaged";
export type Proof = Readonly<{
  seq: number;
  method: AnchorMethod;
  provider: string;
  state: ProofState;
  detail: string;
  /** When the service saw the hash. Unknown for the blockchain, because the proof only names the block. */
  provenAt: Date | null;
}>;

function signerState(fingerprint: string, signers: ExpectedSigners): ProofState {
  if (signers === null) return "signerUnchecked";
  return signers.includes(fingerprint) ? "confirmed" : "unexpected";
}

async function describe(anchor: StoredAnchor, signers: ExpectedSigners): Promise<Proof> {
  const { seq, hash, method, provider } = anchor;
  const proof = { seq, method, provider, provenAt: null };
  try {
    if (method === "rfc3161") {
      const { at, signer, issuer, fingerprint } = await readTimestamp(proofBytes(anchor), hash);
      const detail = `${signer} (${issuer}), certificate ${fingerprint}`;
      return { ...proof, state: signerState(fingerprint, signers), detail, provenAt: at };
    }
    const { blocks } = readOts(proofBytes(anchor), hash);
    if (blocks.length === 0) return { ...proof, state: "pending", detail: "Waiting for the Bitcoin blockchain" };
    const detail = blocks.map(({ height, merkleRoot }) => `Bitcoin block ${height}, merkle root ${merkleRoot}`).join("; ");
    return { ...proof, state: "blockUnchecked", detail };
  } catch (error) {
    if (!(error instanceof ProofError)) throw error;
    return { ...proof, state: "damaged", detail: error.message };
  }
}

export async function listProofs(db: Db, actor: Actor, signers: ExpectedSigners = null): Promise<Proof[]> {
  if (actor.role !== "admin" && actor.role !== "approver") throw new PermissionDenied();
  const newest = await db
    .select()
    .from(historyAnchors)
    .orderBy(desc(historyAnchors.seq), desc(historyAnchors.createdAt))
    .limit(SHOWN_PROOFS);
  const timestamps = newest.filter(({ method }) => method === "rfc3161");
  const blockchain = latestPerEntry(newest.filter(({ method }) => method === "opentimestamps").toReversed());
  const shown = [...timestamps, ...blockchain].toSorted((a, b) => b.seq - a.seq);
  return Promise.all(shown.map((anchor) => describe(anchor, signers)));
}

export const readAnchors = (db: DbOrTx): Promise<StoredAnchor[]> =>
  db.select().from(historyAnchors).orderBy(asc(historyAnchors.seq), asc(historyAnchors.createdAt));

/** The current hash of an entry, and the newest time of all entries up to it. */
export type AnchoredEntry = Readonly<{ hash: string; newestTime: Date }>;

/** Compares stored proofs with the entries in the chain that they were made for. */
export async function checkAnchors(
  anchors: readonly StoredAnchor[],
  entries: ReadonlyMap<number, AnchoredEntry>,
  signers: ExpectedSigners,
): Promise<string[]> {
  const problems: string[] = [];
  for (const anchor of anchors) {
    const { seq, provider } = anchor;
    const current = entries.get(seq);
    if (current === undefined) problems.push(`Entry ${seq}, which was confirmed by ${provider}, is missing.`);
    else if (current.hash !== anchor.hash) problems.push(`Entry ${seq} is not the one that was confirmed by ${provider}.`);
    const { state, provenAt } = await describe(anchor, signers);
    if (state === "damaged") problems.push(`The proof of ${provider} for entry ${seq} is damaged.`);
    if (state === "unexpected") {
      problems.push(`The proof of ${provider} for entry ${seq} was signed with an unexpected certificate.`);
    }
    if (current && provenAt && isTooEarly(provenAt, current.newestTime)) {
      problems.push(`Entries up to ${seq} are dated later than the proof of ${provider} that covers them.`);
    }
  }
  return [...new Set(problems)];
}
