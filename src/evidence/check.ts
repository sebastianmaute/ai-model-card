import { readOts } from "@/anchors/opentimestamps";
import { ProofError } from "@/anchors/proof-error";
import { readTimestamp } from "@/anchors/rfc3161";
import { GENESIS_HASH, contentHash, linkHash } from "@/domain/chain";
import { cardHash, differences, stateAfter, type VersionState } from "@/domain/version-state";
import { envelopeSchema, statementSchema, type Statement } from "./format";
import { fingerprintOf, isSignedBy, parsePublicKey } from "./signing";

/** A "note" is something the reader has to know or do, because the file alone cannot prove it. */
export type Finding = Readonly<{ result: "passed" | "failed" | "note"; text: string }>;

const passed = (text: string): Finding => ({ result: "passed", text });
const failed = (text: string): Finding => ({ result: "failed", text });
const note = (text: string): Finding => ({ result: "note", text });

type Predicate = Statement["predicate"];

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
  const signer = expectedFingerprint?.toLowerCase().replaceAll(/[^0-9a-f]/g, "");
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
  if (wrong.length > 0) return [failed(`The version does not match its history: ${wrong.join(", ")}.`)];
  return [
    passed("Status, approval and card match the history."),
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

async function checkProof({ seq, hash, method, provider, proof }: Predicate["proofs"][number]): Promise<Finding[]> {
  const bytes = Buffer.from(proof, "base64");
  try {
    if (method === "rfc3161") {
      const { at, signer, issuer, fingerprint } = await readTimestamp(bytes, hash);
      return [
        passed(`Entries 1 to ${seq} already existed at ${at.toISOString()}, according to a timestamp by ${signer}.`),
        note(
          `Anyone could give their certificate that name. If it matters, check the certificate of ${signer} ` +
            `(issued by ${issuer}) with the SHA-256 fingerprint ${fingerprint}.`,
        ),
      ];
    }
    const { blocks, pending } = readOts(bytes, hash);
    if (blocks.length === 0) {
      return [note(`Entries 1 to ${seq} are waiting for the Bitcoin blockchain at ${pending.join(", ")}.`)];
    }
    return blocks.map(({ height, merkleRoot }) =>
      note(
        `Entries 1 to ${seq} existed before Bitcoin block ${height}, if that block has the merkle root ${merkleRoot}. ` +
          "Any block explorer shows this and the time.",
      ),
    );
  } catch (error) {
    if (!(error instanceof ProofError)) throw error;
    return [failed(`The proof of ${provider} for entry ${seq} is wrong. ${error.message}`)];
  }
}

async function checkProofs({ proofs, entries }: Predicate, hashes: readonly string[]): Promise<Finding[]> {
  const foreign = proofs.filter(({ seq, hash }) => hashes[seq - 1] !== hash);
  if (foreign.length > 0) {
    return foreign.map(({ seq, provider }) => failed(`The proof of ${provider} for entry ${seq} is for another history.`));
  }
  const findings = (await Promise.all(proofs.map(checkProof))).flat();
  const covered = Math.max(0, ...proofs.map(({ seq }) => seq));
  const open = entries.map(({ seq }) => seq).filter((seq) => seq > covered);
  if (open.length === 0) return findings;
  const names = open.length === 1 ? `Entry ${open[0]} has` : `Entries ${open.join(", ")} have`;
  return [...findings, note(`${names} no outside proof yet, so only the signature of the registry protects them.`)];
}

function describe({ version, people, issuedAt }: Predicate): Finding {
  const nameOf = (id: string | null) => people.find((person) => person.id === id)?.name ?? "unknown";
  const { snapshot, status, approverId, approvedAt, expiresOn, conditions } = version;
  const approval = approverId
    ? ` Approved by ${nameOf(approverId)} at ${approvedAt}, valid until ${expiresOn}. ` +
      `Conditions: ${conditions ?? "none"}.`
    : "";
  return note(`At ${issuedAt}, ${snapshot.model.name} ${snapshot.label} had the status "${status}".${approval}`);
}

/** Checks a package without the registry, its database or a connection. */
export async function checkEvidence(
  file: unknown,
  { fingerprint }: Readonly<{ fingerprint?: string }>,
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
    ...(await checkProofs(predicate, chainHashes(predicate.chain))),
    describe(predicate),
    note("The signature shows that the registry issued this. It is not a personal signature of the approver."),
  ];
}
