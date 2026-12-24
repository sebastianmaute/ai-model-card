import type { KeyObject } from "node:crypto";
import { asc, gt, inArray } from "drizzle-orm";
import { users } from "@/db/auth-schema";
import type { Db, DbOrTx } from "@/db/client";
import { historyEntries } from "@/db/schema";
import { contentHash } from "@/domain/chain";
import { AppError } from "@/domain/errors";
import type { Actor } from "@/domain/lifecycle";
import { cardHash } from "@/domain/version-state";
import { readOts } from "@/anchors/opentimestamps";
import { ProofError } from "@/anchors/proof-error";
import { isValidAt } from "@/evidence/certificate";
import { checkEvidence } from "@/evidence/check";
import { PREDICATE_TYPE, STATEMENT_TYPE, type Envelope, type Signature, type Statement } from "@/evidence/format";
import { publicKeyPem, signStatement } from "@/evidence/signing";
import { logError } from "@/lib/action-result";
import { readAnchors } from "./anchors";
import { listComponents } from "./component-rows";
import { contentOf, record } from "./history";
import { getVersion, type VersionDetail } from "./registry";
import { recordOf } from "./snapshot";

const BATCH_SIZE = 200;

type Predicate = Statement["predicate"];
type Entries = Predicate["entries"];

/** Reads everything once: all hashes, but the content only of this version. */
async function readChain(db: DbOrTx, versionId: string): Promise<{ chain: string[]; entries: Entries }> {
  const chain: string[] = [];
  const entries: Entries = [];
  for (;;) {
    const batch = await db
      .select()
      .from(historyEntries)
      .where(gt(historyEntries.seq, chain.length))
      .orderBy(asc(historyEntries.seq))
      .limit(BATCH_SIZE);
    for (const entry of batch) {
      const content = contentOf(entry);
      chain.push(contentHash(content));
      if (entry.versionId === versionId) entries.push({ seq: entry.seq, content });
    }
    if (batch.length < BATCH_SIZE) return { chain, entries };
  }
}

type Anchor = Awaited<ReturnType<typeof readAnchors>>[number];

/** Null if a blockchain proof is damaged. The integrity check reports it, and it proves nothing in a package. */
function blocksOf({ proof, hash }: Anchor): number | null {
  try {
    return readOts(Buffer.from(proof, "base64"), hash).blocks.length;
  } catch (error) {
    if (error instanceof ProofError) return null;
    throw error;
  }
}

const isReadable = (anchor: Anchor): boolean => anchor.method === "rfc3161" || blocksOf(anchor) !== null;
const isComplete = (anchor: Anchor): boolean => anchor.method === "rfc3161" || (blocksOf(anchor) ?? 0) > 0;

/**
 * For each entry the first proof of each kind that covers it, because that one shows the earliest time.
 * A blockchain proof that is still pending only counts if there is no finished one.
 */
async function readProofs(db: DbOrTx, entries: Entries): Promise<Predicate["proofs"]> {
  // Later proofs of the same entry and kind are more complete, so they replace earlier ones.
  const anchors = [
    ...new Map((await readAnchors(db)).map((anchor) => [`${anchor.method} ${anchor.provider} ${anchor.seq}`, anchor])).values(),
  ];
  const kinds = new Set(anchors.map(({ method, provider }) => `${method} ${provider}`));
  const useful = [...kinds].flatMap((kind) => {
    const ofKind = anchors.filter(({ method, provider }) => `${method} ${provider}` === kind);
    return entries.flatMap(({ seq }) => covering(ofKind, seq) ?? []);
  });
  return [...new Set(useful)].map(({ seq, hash, method, provider, proof }) => ({ seq, hash, method, provider, proof }));
}

function covering(anchors: readonly Anchor[], seq: number): Anchor | undefined {
  const candidates = anchors.filter((anchor) => anchor.seq >= seq);
  return candidates.find(isComplete) ?? candidates.find(isReadable);
}

async function readPeople(db: DbOrTx, version: VersionDetail, entries: Entries): Promise<Predicate["people"]> {
  const ids = [version.model.ownerId, version.submitterId, version.approverId, ...entries.map((e) => e.content.actorId)];
  const known = [...new Set(ids.filter((id) => id !== null))];
  return db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, known)).orderBy(asc(users.id));
}

async function readComponents(db: DbOrTx, versionId: string): Promise<Pick<Predicate, "components">> {
  const list = await listComponents(db, versionId);
  if (list.length === 0) return {};
  const components = list.map(({ type, name, version, release, sourceName, sourceVersion, isInternal }) => {
    return { type, name, version, release, sourceName, sourceVersion, isInternal };
  });
  return { components };
}

async function collect(db: Db, versionId: string, publicKey: string): Promise<Statement> {
  return db.transaction(
    async (tx) => {
      const version = await getVersion(tx, versionId);
      const { chain, entries } = await readChain(tx, version.id);
      const stored = recordOf(version);
      const title = `${version.model.name} ${version.label}`;
      const { sha256 } = version.details;
      return {
        _type: STATEMENT_TYPE,
        subject: [
          ...(sha256 ? [{ name: `${title} (model file)`, digest: { sha256 } }] : []),
          { name: `${title} (card)`, digest: { sha256: cardHash(stored.snapshot) } },
        ],
        predicateType: PREDICATE_TYPE,
        predicate: {
          issuedAt: new Date().toISOString(),
          publicKey,
          version: { id: version.id, ...stored },
          ...(await readComponents(tx, version.id)),
          people: await readPeople(tx, version, entries),
          chain,
          entries,
          proofs: await readProofs(tx, entries),
        },
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export type Signer = Readonly<{
  key: KeyObject;
  /** PEM texts: the certificate for the key, and then those that connect it to the CA. Can be empty. */
  certificates: readonly string[];
  /** Gets a timestamp for the signature, so that it can still be checked after the certificate has expired. */
  timestamp: ((signature: Buffer) => Promise<Buffer>) | null;
}>;

const base64Of = (content: string | Buffer): string => Buffer.from(content).toString("base64");

async function timestampsFor(sig: string, { timestamp }: Signer): Promise<Pick<Signature, "timestamps">> {
  if (!timestamp) return {};
  try {
    return { timestamps: [{ type: "tsp", data: base64Of(await timestamp(Buffer.from(sig, "base64"))) }] };
  } catch (error) {
    if (!(error instanceof ProofError)) throw error;
    // The package is still useful, and the checking tool mentions that the timestamp is missing.
    logError(error);
    return {};
  }
}

async function signWith(statement: Statement, signer: Signer): Promise<Envelope> {
  const envelope = signStatement(statement, signer.key);
  const [certificate, ...intermediates] = signer.certificates.map(base64Of);
  const signatures = await Promise.all(
    envelope.signatures.map(async (signature) => ({
      ...signature,
      ...(certificate ? { certificate, intermediates } : {}),
      ...(await timestampsFor(signature.sig, signer)),
    })),
  );
  return { ...envelope, signatures };
}

/** A package with an expired certificate would be refused by whoever checks it. */
export function refuseInvalid(certificates: readonly string[]): void {
  if (certificates.every((certificate) => isValidAt(certificate, new Date()))) return;
  throw new AppError("The certificate of this registry is not valid at the moment. An administrator has to renew it.");
}

/** Records the download first, so that the package itself shows who asked for it. */
export async function createEvidence(
  db: Db,
  actor: Actor,
  versionId: string,
  signer: Signer,
): Promise<{ title: string; content: string }> {
  refuseInvalid(signer.certificates);
  const { id, label, model } = await getVersion(db, versionId);
  await db.transaction((tx) =>
    record(tx, { action: "export_evidence", actorId: actor.id, modelId: model.id, versionId: id }),
  );
  const envelope = await signWith(await collect(db, id, publicKeyPem(signer.key)), signer);
  // Never sign something that the checking tool would refuse.
  const problems = (await checkEvidence(envelope, {})).filter(({ result }) => result === "failed");
  if (problems.length > 0) {
    throw new AppError(
      `No evidence package can be made. ${problems.map(({ text }) => text).join(" ")} ` +
        "An admin or approver can find more on the integrity page.",
    );
  }
  return { title: `${model.name} ${label}`, content: JSON.stringify(envelope, null, 2) };
}
