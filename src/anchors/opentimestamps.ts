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

/** Checks that a stored `.ots` file belongs to this text, and returns where the hash is recorded. */
export function readOts(proof: Buffer, text: string): OtsProof {
  const { digest, tree } = openProof(proof, text);
  const found = attestationsIn(tree, digest);
  return {
    blocks: found
      .filter(({ attestation }) => attestation.tag === BITCOIN)
      .map(({ attestation, message }) => ({
        height: new ByteReader(attestation.payload).number(),
        // Bitcoin shows hashes with the bytes in reverse order.
        merkleRoot: Buffer.from(message.toReversed()).toString("hex"),
      })),
    pending: found.filter(({ attestation }) => attestation.tag === PENDING).map(({ attestation }) => calendarOf(attestation)),
  };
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
      const { blocks, pending } = readOts(proofOf([tree]), text);
      if (blocks.length + pending.length === 0) throw new ProofError("The calendar promised nothing.");
      return tree;
    }),
  );
  const trees = answers.flatMap((answer) => (answer.status === "fulfilled" ? [answer.value] : []));
  if (trees.length === 0) throw new ProofError("No calendar accepted the hash.");
  return proofOf(trees);
}

type TrustCheck = (calendar: string) => boolean;

/** What the calendar added since, or null if there is nothing yet. */
async function completion(attestation: Attestation, message: Buffer, isTrusted: TrustCheck): Promise<OtsNode | null> {
  if (attestation.tag !== PENDING) return null;
  const calendar = calendarOf(attestation);
  // The address comes from the proof, so it could point anywhere.
  if (!isTrusted(calendar)) return null;
  try {
    const answer = await fetchProof(`${calendar}/timestamp/${message.toString("hex")}`, { headers: ACCEPT });
    return answer && parseTree(answer);
  } catch (error) {
    // One calendar that is down must not stop the others. The next run asks again.
    if (error instanceof ProofError) return null;
    throw error;
  }
}

async function completed(node: OtsNode, message: Buffer, isTrusted: TrustCheck): Promise<OtsNode> {
  const own = await Promise.all(
    node.attestations.map(
      async (attestation) =>
        (await completion(attestation, message, isTrusted)) ?? { attestations: [attestation], steps: [] },
    ),
  );
  const steps = await Promise.all(
    node.steps.map(async (step) => ({ ...step, next: await completed(step.next, applyStep(step, message), isTrusted) })),
  );
  return merged([...own, { attestations: [], steps }]);
}

/** Returns the proof with its Bitcoin block, or null as long as no calendar has one. */
export async function upgradeOts(proof: Buffer, text: string, isTrusted: TrustCheck): Promise<Buffer | null> {
  const { digest, tree } = openProof(proof, text);
  const upgraded = writeProof(digest, await completed(tree, digest, isTrusted));
  return readOts(upgraded, text).blocks.length > 0 ? upgraded : null;
}
