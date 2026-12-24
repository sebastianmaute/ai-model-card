import { readOts } from "@/anchors/opentimestamps";
import { ProofError } from "@/anchors/proof-error";
import { isTooEarly, readTimestamp } from "@/anchors/rfc3161";
import { GENESIS_HASH, contentHash, linkHash } from "@/domain/chain";
import { effectiveStatus } from "@/domain/lifecycle";
import { cardHash, differences, stateAfter, type VersionState } from "@/domain/version-state";
import { checkSignature } from "./certificate";
import { checkComponents, describeOpenFindings } from "./components";
import {
  failed,
  isSameFingerprint,
  isSignerChecked,
  note,
  passed,
  quoted,
  signerFinding,
  type CheckOptions,
  type Finding,
} from "./findings";
import { envelopeSchema, statementSchema, type Statement } from "./format";
import { fingerprintOf, isSignedBy, parsePublicKey } from "./signing";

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

function checkKey(actual: string, options: CheckOptions): Finding[] {
  if (options.fingerprint !== undefined) {
    return isSameFingerprint(options.fingerprint, actual)
      ? [passed("It was signed with the expected key.")]
      : [failed("It was signed with another key.")];
  }
  if (isSignerChecked(options)) return [];
  return [
    note(
      `This run has not checked who signed. The key has the fingerprint ${actual}. ` +
        "Compare it with the one you got directly from the operator of the registry, or use --key.",
    ),
  ];
}

/** Checks the signature, and only returns the content if it is correct. */
async function open(file: unknown, options: CheckOptions): Promise<Opened | Finding> {
  const envelope = envelopeSchema.safeParse(file);
  const payload = envelope.success ? Buffer.from(envelope.data.payload, "base64") : null;
  const statement = statementSchema.safeParse(payload && parseJson(payload.toString("utf8")));
  if (!envelope.success || !payload || !statement.success) return failed("This is not an evidence package.");

  const key = parsePublicKey(statement.data.predicate.publicKey);
  const signature = key && envelope.data.signatures.find(({ sig }) => isSignedBy(payload, sig, key));
  if (!key || !signature) return failed("The package was changed after it was signed.");
  const findings = [
    passed("The package is unchanged since it was signed."),
    ...checkKey(fingerprintOf(key), options),
    ...(await checkSignature(signature, key, options)),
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
type ProofResult = Readonly<{ covers: number; findings: Finding[]; isFromExpectedSigner?: boolean }>;

async function checkTimestamp({ seq, hash, proof }: Proof, entries: Entries, signers: readonly string[]): Promise<ProofResult> {
  const timestamp = await readTimestamp(Buffer.from(proof, "base64"), hash);
  const at = timestamp.at.toISOString();
  const tooNew = entries.filter((entry) => entry.seq <= seq && isTooEarly(timestamp.at, new Date(entry.content.at)));
  if (tooNew.length > 0) {
    const names = tooNew.map((entry) => entry.seq).join(", ");
    return { covers: 0, findings: [failed(`Entries ${names} are dated later than the timestamp of ${at} that covers them.`)] };
  }
  const existed = passed(`Entries 1 to ${seq} already existed at ${at}, according to a timestamp by ${quoted(timestamp.signer)}.`);
  const signer = signerFinding(timestamp, signers);
  return { covers: seq, findings: [existed, signer], isFromExpectedSigner: signer.result === "passed" };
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

/**
 * Whoever asks for a certified timestamp must not get a success without one. Otherwise someone could rewrite
 * the history and delete the proofs. For a version without an approval, its creation has to be covered.
 */
function checkCertifiedTime(entries: Entries, results: readonly ProofResult[], signers: readonly string[]): Finding[] {
  if (signers.length === 0) return [];
  const entry = entries.findLast(({ content }) => content.action === "approve") ?? entries.at(0);
  if (!entry) return [failed("The package contains no history that a timestamp could cover.")];
  const { seq } = entry;
  if (results.some(({ covers, isFromExpectedSigner }) => isFromExpectedSigner && covers >= seq)) return [];
  return [
    failed(
      `Entry ${seq} of the history has no timestamp from an expected certificate. ` +
        "If it is new, download the package again after the registry has got its next timestamp.",
    ),
  ];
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
  const findings = [...results.flatMap((result) => result.findings), ...checkCertifiedTime(entries, results, signers)];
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
export async function checkEvidence(file: unknown, options: CheckOptions): Promise<readonly Finding[]> {
  const { timestampSigners = [], now = new Date() } = options;
  const opened = await open(file, options);
  if ("result" in opened) return [opened];
  const { statement, findings } = opened;
  const { predicate } = statement;
  return [
    ...findings,
    ...checkEntries(predicate),
    ...checkVersion(predicate),
    ...checkSubjects(statement),
    ...checkComponents(predicate),
    ...(await checkProofs(predicate, chainHashes(predicate.chain), timestampSigners)),
    describe(predicate, now),
    ...describeOpenFindings(predicate),
    note("The signature shows that the registry issued this. It is not a personal signature of the approver."),
  ];
}

export type { CheckOptions, Finding };
