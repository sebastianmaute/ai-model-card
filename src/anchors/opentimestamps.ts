import { createHash, randomBytes } from "node:crypto";
import { fetchProof } from "./fetch-proof";
import {
  BITCOIN,
  ByteReader,
  PENDING,
  append,
  applyStep,
  hashed,
  parseProof,
  parseTree,
  writeProof,
  type Attestation,
  type OtsNode,
} from "./ots-format";
import { ProofError } from "./proof-error";

const NONCE_BYTES = 16;
const ACCEPT = { accept: "application/vnd.opentimestamps.v1" };

/** Public calendars that collect hashes and write them to the Bitcoin blockchain together, for free. */
export const PUBLIC_CALENDARS: readonly string[] = [
  "https://a.pool.opentimestamps.org",
  "https://b.pool.opentimestamps.org",
  "https://a.pool.eternitywall.com",
];

/** The same list of calendars that the official client trusts. */
export const isPublicCalendar = (address: string): boolean =>
  /^https:\/\/[a-z0-9.-]+\.calendar\.(opentimestamps\.org|eternitywall\.com|catallaxy\.com)$/.test(address);

export type OtsProof = Readonly<{
  /** Whoever looks up the block must find this merkle root in it. The proof itself does not contain the block. */
  blocks: readonly Readonly<{ height: number; merkleRoot: string }>[];
  /** Calendars that promised to write the hash to the blockchain. */
  pending: readonly string[];
}>;

const digestOf = (text: string): Buffer => createHash("sha256").update(text, "utf8").digest();

const calendarOf = ({ payload }: Attestation): string => new ByteReader(payload).value().toString("utf8");

function openProof(proof: Buffer, text: string): { digest: Buffer; tree: OtsNode } {
  const opened = parseProof(proof);
  if (!opened.digest.equals(digestOf(text))) throw new ProofError("The blockchain proof is for something else.");
  return opened;
}

type Found = Readonly<{ attestation: Attestation; message: Buffer }>;

const attestationsIn = (node: OtsNode, message: Buffer): Found[] => [
  ...node.attestations.map((attestation) => ({ attestation, message })),
  ...node.steps.flatMap((step) => attestationsIn(step.next, applyStep(step, message))),
];

function recordsIn(tree: OtsNode, message: Buffer): OtsProof {
  const found = attestationsIn(tree, message);
  return {
    blocks: found
      .filter(({ attestation }) => attestation.tag === BITCOIN)
      .map(({ attestation, message: root }) => ({
        height: new ByteReader(attestation.payload).number(),
        // Bitcoin shows hashes with the bytes in reverse order.
        merkleRoot: Buffer.from(root.toReversed()).toString("hex"),
      })),
    pending: found.filter(({ attestation }) => attestation.tag === PENDING).map(({ attestation }) => calendarOf(attestation)),
  };
}

const isEmpty = ({ blocks, pending }: OtsProof): boolean => blocks.length + pending.length === 0;

/** Checks that a stored `.ots` file belongs to this text, and returns where the hash is recorded. */
export function readOts(proof: Buffer, text: string): OtsProof {
  const { digest, tree } = openProof(proof, text);
  return recordsIn(tree, digest);
}

const merged = (trees: readonly OtsNode[]): OtsNode => ({
  attestations: trees.flatMap((tree) => tree.attestations),
  steps: trees.flatMap((tree) => tree.steps),
});

/** Asks calendars to record the text. They receive a hash that is mixed with a random number. */
export async function requestOts(text: string, calendars: readonly string[]): Promise<Buffer> {
  const digest = digestOf(text);
  const nonce = randomBytes(NONCE_BYTES);
  const commitment = createHash("sha256").update(digest).update(nonce).digest();
  const proofOf = (trees: readonly OtsNode[]): Buffer =>
    writeProof(digest, { attestations: [], steps: [append(nonce, { attestations: [], steps: [hashed(merged(trees))] })] });
  const answers = await Promise.allSettled(
    calendars.map(async (calendar) => {
      const answer = await fetchProof(`${calendar}/digest`, {
        method: "POST",
        headers: ACCEPT,
        body: new Uint8Array(commitment),
      });
      if (!answer) throw new ProofError("The calendar address does not exist.");
      const tree = parseTree(answer);
      // Stored proofs cannot be replaced, so one bad calendar must not spoil those of the others.
      if (isEmpty(readOts(proofOf([tree]), text))) throw new ProofError("The calendar promised nothing.");
      return tree;
    }),
  );
  const trees = answers.flatMap((answer) => (answer.status === "fulfilled" ? [answer.value] : []));
  if (trees.length === 0) throw new ProofError("No calendar accepted the hash.");
  return proofOf(trees);
}

type TrustCheck = (calendar: string) => boolean;

type Answers = ReadonlyMap<Attestation, OtsNode>;

/** The same tree with what calendars added since in place of their promises. */
const completed = (node: OtsNode, answers: Answers): OtsNode =>
  merged([
    ...node.attestations.map((attestation) => answers.get(attestation) ?? { attestations: [attestation], steps: [] }),
    { attestations: [], steps: node.steps.map((step) => ({ ...step, next: completed(step.next, answers) })) },
  ]);

/** What the calendar added since, or null if there is nothing usable yet. */
async function completion(
  { attestation, message }: Found,
  isTrusted: TrustCheck,
  check: (answers: Answers) => void,
): Promise<OtsNode | null> {
  if (attestation.tag !== PENDING) return null;
  const calendar = calendarOf(attestation);
  // The address comes from the proof, so it could point anywhere.
  if (!isTrusted(calendar)) return null;
  try {
    const answer = await fetchProof(`${calendar}/timestamp/${message.toString("hex")}`, { headers: ACCEPT });
    if (!answer) return null;
    const tree = parseTree(answer);
    if (isEmpty(recordsIn(tree, message))) return null;
    check(new Map([[attestation, tree]]));
    return tree;
  } catch (error) {
    // One calendar that is down or gives bad answers must not stop the others. The next run asks again.
    if (error instanceof ProofError) return null;
    throw error;
  }
}

/** Returns the proof with every Bitcoin block that calendars added since, or null if there is no new one. */
export async function upgradeOts(proof: Buffer, text: string, isTrusted: TrustCheck): Promise<Buffer | null> {
  const { digest, tree } = openProof(proof, text);
  const proofWith = (answers: Answers): Buffer => writeProof(digest, completed(tree, answers));
  const answers = await Promise.all(
    attestationsIn(tree, digest).map(async (found) => {
      // Reading the whole proof with this answer also notices paths that are too deep only in total.
      const added = await completion(found, isTrusted, (answer) => readOts(proofWith(answer), text));
      return added ? ([[found.attestation, added]] as const) : [];
    }),
  );
  const upgraded = proofWith(new Map(answers.flat()));
  return readOts(upgraded, text).blocks.length > recordsIn(tree, digest).blocks.length ? upgraded : null;
}
