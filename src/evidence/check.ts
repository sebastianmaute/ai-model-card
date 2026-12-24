import { readOts } from "@/anchors/opentimestamps";
import { ProofError } from "@/anchors/proof-error";
import { isTooEarly, readTimestamp, type Timestamp } from "@/anchors/rfc3161";
import { GENESIS_HASH, contentHash, linkHash } from "@/domain/chain";
import { effectiveStatus } from "@/domain/lifecycle";
import { cardHash, differences, stateAfter, type VersionState } from "@/domain/version-state";
import { envelopeSchema, statementSchema, type Statement } from "./format";
import { fingerprintOf, isSignedBy, parsePublicKey } from "./signing";

/** A "note" is something the reader has to know or do, because the file alone cannot prove it. */
export type Finding = Readonly<{ result: "passed" | "failed" | "note"; text: string }>;

/** Characters that could move the cursor, hide text, reverse it or begin a new line. */
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu;
const printable = (text: string): string => text.replaceAll(CONTROL, " ").replaceAll(/ {2,}/g, " ");

// All text goes through `printable`, because parts of it come from a file that anyone may have written.
const passed = (text: string): Finding => ({ result: "passed", text: printable(text) });
const failed = (text: string): Finding => ({ result: "failed", text: printable(text) });
const note = (text: string): Finding => ({ result: "note", text: printable(text) });

/** Marks where text from the file starts and ends, so that it cannot be taken for a result of this check. */
const quoted = (text: string | null): string => JSON.stringify(text ?? "");

const hexOf = (fingerprint: string): string => fingerprint.toLowerCase().replaceAll(/[^0-9a-f]/g, "");

export type CheckOptions = Readonly<{
  /** The expected signer of the package. */
  fingerprint?: string;
  /** The only certificates that timestamps may have. Empty if any may. */
  timestampSigners?: readonly string[];
  now?: Date;
}>;

type Predicate = Statement["predicate"];
type Entries = Predicate["entries"];

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

type Opened = Readonly<{ statement: Statement; findings: readonly Finding[] }>;

/** Checks the signature, and only returns the content if it is correct. */
function open(file: unknown, expectedFingerprint: string | undefined): Opened | Finding {
  const envelope = envelopeSchema.safeParse(file);
  const payload = envelope.success ? Buffer.from(envelope.data.payload, "base64") : null;
  const statement = statementSchema.safeParse(payload && parseJson(payload.toString("utf8")));
  if (!envelope.success || !payload || !statement.success) return failed("This is not an evidence package.");

  const key = parsePublicKey(statement.data.predicate.publicKey);
  const isIntact = key && envelope.data.signatures.some(({ sig }) => isSignedBy(payload, sig, key));
  if (!isIntact) return failed("The package was changed after it was signed.");

  const fingerprint = fingerprintOf(key);
  const signer = expectedFingerprint === undefined ? undefined : hexOf(expectedFingerprint);
  const findings = [
    passed("The package is unchanged since it was signed."),
    ...(signer === undefined
      ? [
          note(
            `This run has not checked who signed. The key has the fingerprint ${fingerprint}. ` +
              "Compare it with the one you got directly from the operator of the registry, or use --key.",
          ),
        ]
      : [signer === fingerprint ? passed("It was signed with the expected key.") : failed("It was signed with another key.")]),
  ];
  return { statement: statement.data, findings };
}

/** The chain hash after every entry. The first item belongs to entry 1. */
function chainHashes(contentHashes: readonly string[]): string[] {
  const hashes: string[] = [];
  let previous = GENESIS_HASH;
  for (const own of contentHashes) {
    previous = linkHash(previous, own);
    hashes.push(previous);
  }
  return hashes;
}

function checkEntries({ entries, chain, version }: Predicate): Finding[] {
  const wrong = entries.filter(({ seq, content }) => contentHash(content) !== chain[seq - 1]);
  const isOrdered = entries.every(({ seq }, index) => index === 0 || seq > entries[index - 1].seq);
  const isOwn = entries.every(({ content }) => content.versionId === version.id);
  if (wrong.length > 0 || !isOrdered || !isOwn || entries[0]?.content.action !== "create") {
    return [failed("The history entries in the package do not fit into the chain.")];
  }
  return [
    passed(`All ${entries.length} history entries of this version are at their place in the chain of ${chain.length}.`),
    note(
      "The other entries of the chain are only included as hashes. That none of them is about this version " +
        "is a statement of the registry.",
    ),
  ];
}

function checkVersion({ version, entries }: Predicate): Finding[] {
  let state: VersionState | undefined;
  for (const { content } of entries) state = stateAfter(state, content);
  const wrong = state ? differences(version, state) : ["everything"];
  const violations = state?.violations ?? [];
  if (wrong.length > 0 || violations.length > 0) {
    return [
      ...(wrong.length > 0 ? [failed(`The version does not match its history: ${wrong.join(", ")}.`)] : []),
      ...(violations.length > 0 ? [failed(`The history breaks the rules: ${violations.join("; ")}.`)] : []),
    ];
  }
  return [
    passed("Status, approval and card match the history."),
    passed("The history follows the rules. Nobody decided on a version that they had worked on."),
    ...(version.status === "draft" ? [note("This version is a draft. The history does not protect the text of drafts.")] : []),
  ];
}

function checkSubjects({ subject, predicate }: Statement): Finding[] {
  const { snapshot } = predicate.version;
  const expected = [...(snapshot.sha256 ? [snapshot.sha256] : []), cardHash(snapshot)];
  const isSame = subject.length === expected.length && subject.every(({ digest }, index) => digest.sha256 === expected[index]);
  if (!isSame) return [failed("The package names another model file or card than its content.")];
  return snapshot.sha256
    ? [note(`It applies to the model file with the SHA-256 hash ${snapshot.sha256}. Compare it with your file.`)]
    : [note("The registry does not know the hash of the model file, so the package cannot show which file was approved.")];
}

type Proof = Predicate["proofs"][number];
/** A pending proof is only a promise, so it does not cover anything yet. */
type ProofResult = Readonly<{ covers: number; findings: Finding[] }>;

const signerFinding = (
  { signer, issuer, fingerprint }: Timestamp,
  signers: readonly string[],
): Finding => {
  if (signers.length === 0) {
    return note(
      `Anyone could give their certificate that name. If it matters, check the certificate of ${quoted(signer)} ` +
        `(issued by ${quoted(issuer)}) with the SHA-256 fingerprint ${fingerprint}.`,
    );
  }
  return signers.map(hexOf).includes(fingerprint)
    ? passed("The timestamp was signed with an expected certificate.")
    : failed(`The timestamp was signed with an unexpected certificate: ${fingerprint}.`);
};

async function checkTimestamp({ seq, hash, proof }: Proof, entries: Entries, signers: readonly string[]): Promise<ProofResult> {
  const timestamp = await readTimestamp(Buffer.from(proof, "base64"), hash);
  const at = timestamp.at.toISOString();
  const tooNew = entries.filter((entry) => entry.seq <= seq && isTooEarly(timestamp.at, new Date(entry.content.at)));
  if (tooNew.length > 0) {
    const names = tooNew.map((entry) => entry.seq).join(", ");
    return { covers: 0, findings: [failed(`Entries ${names} are dated later than the timestamp of ${at} that covers them.`)] };
  }
  const existed = passed(`Entries 1 to ${seq} already existed at ${at}, according to a timestamp by ${quoted(timestamp.signer)}.`);
  return { covers: seq, findings: [existed, signerFinding(timestamp, signers)] };
}

function checkBlockchain({ seq, hash, proof }: Proof): ProofResult {
  const { blocks, pending } = readOts(Buffer.from(proof, "base64"), hash);
  if (blocks.length === 0) {
    const calendars = pending.map(quoted).join(", ");
    return { covers: 0, findings: [note(`Entries 1 to ${seq} are waiting for the Bitcoin blockchain at ${calendars}.`)] };
  }
  const findings = blocks.map(({ height, merkleRoot }) =>
    note(
      `Entries 1 to ${seq} existed before Bitcoin block ${height}, if that block has the merkle root ${merkleRoot}. ` +
        "Any block explorer shows this and the time.",
    ),
  );
  return { covers: seq, findings };
}

async function checkProof(proof: Proof, entries: Entries, signers: readonly string[]): Promise<ProofResult> {
  try {
    return proof.method === "rfc3161" ? await checkTimestamp(proof, entries, signers) : checkBlockchain(proof);
  } catch (error) {
    if (!(error instanceof ProofError)) throw error;
    const text = `The proof of ${quoted(proof.provider)} for entry ${proof.seq} is wrong. ${error.message}`;
    return { covers: 0, findings: [failed(text)] };
  }
}

async function checkProofs(
  { proofs, entries }: Predicate,
  hashes: readonly string[],
  signers: readonly string[],
): Promise<Finding[]> {
  const foreign = proofs.filter(({ seq, hash }) => hashes[seq - 1] !== hash);
  if (foreign.length > 0) {
    return foreign.map(({ seq, provider }) => failed(`The proof of ${quoted(provider)} for entry ${seq} is for another history.`));
  }
  const results = await Promise.all(proofs.map((proof) => checkProof(proof, entries, signers)));
  const findings = results.flatMap((result) => result.findings);
  const covered = Math.max(0, ...results.map(({ covers }) => covers));
  const open = entries.map(({ seq }) => seq).filter((seq) => seq > covered);
  if (open.length === 0) return findings;
  const names = open.length === 1 ? `Entry ${open[0]} has` : `Entries ${open.join(", ")} have`;
  return [...findings, note(`${names} no outside proof yet, so only the signature of the registry protects them.`)];
}

const dayOf = (time: string): string => time.slice(0, 10);

function describe({ version, issuedAt }: Predicate, now: Date): Finding {
  const { snapshot, approverId, approverName, approvedAt, expiresOn, conditions } = version;
  const status = effectiveStatus(version.status, expiresOn, dayOf(issuedAt));
  const hasExpiredSince = status !== effectiveStatus(version.status, expiresOn, dayOf(now.toISOString()));
  const approval = approverId
    ? ` Approved by ${quoted(approverName)} at ${approvedAt}, valid until ${expiresOn}. ` +
      `Conditions: ${conditions === null ? "none" : quoted(conditions)}.`
    : "";
  return note(
    `At ${issuedAt}, ${quoted(`${snapshot.model.name} ${snapshot.label}`)} had the status "${status}".${approval}` +
      (hasExpiredSince ? " The approval has expired since." : ""),
  );
}

/** Checks a package without the registry, its database or a connection. */
export async function checkEvidence(
  file: unknown,
  { fingerprint, timestampSigners = [], now = new Date() }: CheckOptions,
): Promise<readonly Finding[]> {
  const opened = open(file, fingerprint);
  if ("result" in opened) return [opened];
  const { statement, findings } = opened;
  const { predicate } = statement;
  return [
    ...findings,
    ...checkEntries(predicate),
    ...checkVersion(predicate),
    ...checkSubjects(statement),
    ...(await checkProofs(predicate, chainHashes(predicate.chain), timestampSigners)),
    describe(predicate, now),
    note("The signature shows that the registry issued this. It is not a personal signature of the approver."),
  ];
}
