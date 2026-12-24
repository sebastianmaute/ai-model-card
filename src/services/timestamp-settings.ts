import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { ProofError } from "@/anchors/proof-error";
import { readTimestamp, type Timestamp } from "@/anchors/rfc3161";
import type { Db } from "@/db/client";
import { historyAnchors, type TrustedSigner } from "@/db/schema";
import { ValidationFailed } from "@/domain/errors";
import type { Actor } from "@/domain/lifecycle";
import { shortText } from "@/domain/plain-text";
import { requestFromSigner } from "./anchors";
import { parseInput } from "./input";
import { changeSettings, refuseIfOnServer, requireAdmin, type AppSettings, type ServerSettings } from "./settings";

const MAX_NAME_LENGTH = 200;
const TEST_BYTES = 32;

/** Also runs for texts that are no address, which are refused before. */
function hasLogin(url: string): boolean {
  const parsed = URL.parse(url);
  return parsed !== null && (parsed.username !== "" || parsed.password !== "");
}

const providerUrl = z
  .string()
  .trim()
  .max(2_000, "Use at most 2000 characters.")
  .pipe(z.url({ protocol: /^https?$/, error: "Enter an address that begins with http:// or https://." }))
  .refine((url) => !hasLogin(url), "The address must not contain a user name or password.");

const provider = z.object({ url: providerUrl, fingerprint: z.string().regex(/^[0-9a-f]{64}$/, "Test the provider first.") });

/** Names come from a certificate, so they can contain anything. */
const signerOf = ({ fingerprint, signer, issuer, expires }: Timestamp): TrustedSigner => ({
  fingerprint,
  signer: shortText(signer, MAX_NAME_LENGTH),
  issuer: shortText(issuer, MAX_NAME_LENGTH),
  expires: expires.toISOString(),
});

/** Gets a real timestamp for random data, so that nothing about this registry is sent. */
async function askProvider(url: string): Promise<TrustedSigner> {
  const content = randomBytes(TEST_BYTES);
  try {
    return signerOf(await readTimestamp(await requestFromSigner(url, content, null), content));
  } catch (error) {
    if (error instanceof ProofError) throw new ValidationFailed({ url: error.message });
    throw error;
  }
}

/** Shows who signs the timestamps of a provider. Saves nothing. */
export async function testProvider(actor: Actor, url: string): Promise<TrustedSigner> {
  requireAdmin(actor);
  return askProvider(parseInput(z.object({ url: providerUrl }), { url }).url);
}

const withSigner = (settings: AppSettings, signer: TrustedSigner): AppSettings => {
  const trusted = settings.trustedSigners ?? [];
  const isKnown = trusted.some(({ fingerprint }) => fingerprint === signer.fingerprint);
  return isKnown ? settings : { ...settings, trustedSigners: [...trusted, signer] };
};

/** Saves the address and trusts the certificate that the admin has seen. Values from the server stay as they are. */
export async function trustProvider(
  db: Db,
  actor: Actor,
  input: Readonly<{ url: string; fingerprint: string }>,
  server: ServerSettings,
): Promise<void> {
  requireAdmin(actor);
  const { url, fingerprint } = parseInput(provider, input);
  const isUrlOnServer = server.TIMESTAMP_URL !== "";
  const areSignersOnServer = server.TIMESTAMP_CERTIFICATES.length > 0;
  if (url !== server.TIMESTAMP_URL) refuseIfOnServer(isUrlOnServer);
  if (areSignersOnServer && !server.TIMESTAMP_CERTIFICATES.includes(fingerprint)) {
    throw new ValidationFailed({ url: "The trusted certificates are set on the server, and this one is not among them." });
  }
  // Before the transaction, because the provider can be slow.
  const signer = await askProvider(url);
  if (signer.fingerprint !== fingerprint) {
    throw new ValidationFailed({ url: "The provider now uses another certificate. Test it again." });
  }
  await changeSettings(db, actor, (current) => {
    const next = isUrlOnServer ? current : { ...current, timestampUrl: url };
    return areSignersOnServer ? next : withSigner(next, signer);
  });
}

/** Everyone who signed a stored timestamp, each once. Damaged ones are left to the integrity check. */
async function storedSigners(db: Db): Promise<TrustedSigner[]> {
  const anchors = await db
    .select({ hash: historyAnchors.hash, proof: historyAnchors.proof })
    .from(historyAnchors)
    .where(eq(historyAnchors.method, "rfc3161"))
    .orderBy(historyAnchors.seq, historyAnchors.createdAt);
  const signers = new Map<string, TrustedSigner>();
  for (const { hash, proof } of anchors) {
    try {
      const signer = signerOf(await readTimestamp(Buffer.from(proof, "base64"), hash));
      signers.set(signer.fingerprint, signer);
    } catch (error) {
      if (!(error instanceof ProofError)) throw error;
    }
  }
  return [...signers.values()];
}

/** The signers of stored proofs that would count as unexpected with these trusted fingerprints. */
export async function unexpectedSigners(db: Db, actor: Actor, trusted: readonly string[]): Promise<TrustedSigner[]> {
  requireAdmin(actor);
  return (await storedSigners(db)).filter(({ fingerprint }) => !trusted.includes(fingerprint));
}

/** Trusts a certificate that its provider may no longer use, so that it cannot be tested. */
export async function trustStoredSigner(
  db: Db,
  actor: Actor,
  fingerprint: string,
  server: ServerSettings,
): Promise<void> {
  requireAdmin(actor);
  refuseIfOnServer(server.TIMESTAMP_CERTIFICATES.length > 0);
  const signer = (await storedSigners(db)).find((stored) => stored.fingerprint === fingerprint);
  if (!signer) throw new ValidationFailed({}, "No stored proof was signed with this certificate.");
  await changeSettings(db, actor, (current) => withSigner(current, signer));
}

export async function switchProviderOff(db: Db, actor: Actor, server: ServerSettings): Promise<void> {
  requireAdmin(actor);
  refuseIfOnServer(server.TIMESTAMP_URL !== "");
  await changeSettings(db, actor, (current) => ({ ...current, timestampUrl: null }));
}

/** Proofs with this certificate are reported from now on. */
export async function removeSigner(db: Db, actor: Actor, fingerprint: string, server: ServerSettings): Promise<void> {
  requireAdmin(actor);
  refuseIfOnServer(server.TIMESTAMP_CERTIFICATES.length > 0);
  await changeSettings(db, actor, (current) => {
    const trusted = current.trustedSigners ?? [];
    const others = trusted.filter((signer) => signer.fingerprint !== fingerprint);
    if (others.length === trusted.length) return current;
    const hasProvider = server.TIMESTAMP_URL !== "" || current.timestampUrl !== null;
    if (others.length === 0 && hasProvider) {
      throw new ValidationFailed({}, "Switch the provider off first. Without a trusted certificate, its timestamps would be refused.");
    }
    return { ...current, trustedSigners: others };
  });
}
