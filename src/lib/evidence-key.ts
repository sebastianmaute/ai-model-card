import type { KeyObject } from "node:crypto";
import type { DbOrTx } from "@/db/client";
import { AppError } from "@/domain/errors";
import { belongsTo, describeCertificate, readCertificates, type CertificateDetails } from "@/evidence/certificate";
import { readSigningKey } from "@/evidence/signing";
import { requestFromSigner } from "@/services/anchors";
import { refuseInvalid, type Signer } from "@/services/evidence";
import { expiryWarning } from "@/services/certificate-settings";
import { effectiveSettings } from "@/services/settings";
import { env } from "./env";

/** Why no evidence package can be made. The message names a setting, but never a path. */
export class EvidenceUnusable extends AppError {}

let cached: Readonly<{ file: string; key: KeyObject }> | undefined;

/** The readers below only throw errors that say what is wrong with a file without showing any of it. */
function readFileSetting<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    throw new EvidenceUnusable(error instanceof Error ? error.message : "A file cannot be read.");
  }
}

/** The key that signs evidence packages, or null if this installation does not offer them. */
export function evidenceKey(): KeyObject | null {
  const { EVIDENCE_KEY_FILE: file } = env();
  if (file === "") return null;
  if (cached?.file !== file) cached = { file, key: readFileSetting(() => readSigningKey(file)) };
  return cached.key;
}

/** The key can be replaced after a certificate was stored for it. */
function checkStored(certificates: readonly string[], key: KeyObject): readonly string[] {
  const [own] = certificates;
  if (own === undefined) return certificates;
  let fits: boolean;
  try {
    certificates.forEach(describeCertificate);
    fits = belongsTo(own, key);
  } catch {
    throw new EvidenceUnusable("The stored certificate is damaged. An administrator can replace it on the Settings page.");
  }
  if (fits) return certificates;
  throw new EvidenceUnusable(
    "The stored certificate belongs to another signing key. An administrator can replace it on the Settings page.",
  );
}

/** The certificate file or, without one, what an admin stored. Can be empty. */
export async function evidenceCertificates(db: DbOrTx, key: KeyObject): Promise<readonly string[]> {
  const { EVIDENCE_CERTIFICATE_FILE: file } = env();
  if (file !== "") return readFileSetting(() => readCertificates(file, key));
  return checkStored((await effectiveSettings(db, env())).certificates.value, key);
}

/** The key together with its optional certificates. Read when a package is made, so that a renewed one is used at once. */
export async function evidenceSigner(db: DbOrTx): Promise<Signer | null> {
  const key = evidenceKey();
  if (key === null) return null;
  const certificates = await evidenceCertificates(db, key);
  const { timestampUrl, signers } = await effectiveSettings(db, env());
  const url = timestampUrl.value;
  // Without a certificate nothing expires, so the app does not need to contact anyone.
  const needsTimestamp = certificates.length > 0 && url !== null;
  return {
    key,
    certificates,
    timestamp: needsTimestamp ? (signature) => requestFromSigner(url, signature, signers.value) : null,
  };
}

export type CertificateOverview = Readonly<{
  hasKey: boolean;
  details: CertificateDetails | null;
  /** What admins and approvers have to know, for example that the certificate ends soon. */
  warning: string | null;
}>;

/** What pages show about the certificate. Never throws because of a file. */
export async function certificateOverview(db: DbOrTx): Promise<CertificateOverview> {
  let key: KeyObject | null = null;
  try {
    key = evidenceKey();
    const chain = key === null ? [] : (await evidenceCertificates(db, key)).map(describeCertificate);
    const [details] = chain;
    if (!details) return { hasKey: key !== null, details: null, warning: null };
    // A package needs the whole chain, so the first certificate that ends counts.
    const firstEnd = new Date(Math.min(...chain.map(({ expires }) => expires.getTime())));
    return { hasKey: true, details, warning: expiryWarning(firstEnd, new Date()) };
  } catch (error) {
    if (error instanceof AppError) return { hasKey: key !== null, details: null, warning: error.message };
    throw error;
  }
}

export type EvidenceStatus = Readonly<{ state: "off" | "ready" } | { state: "unusable"; message: string }>;

/** Whether packages can be made. Pages use this, because a missing file must not break them. */
export async function evidenceStatus(db: DbOrTx): Promise<EvidenceStatus> {
  try {
    const signer = await evidenceSigner(db);
    if (signer === null) return { state: "off" };
    refuseInvalid(signer.certificates);
    return { state: "ready" };
  } catch (error) {
    if (error instanceof AppError) return { state: "unusable", message: error.message };
    throw error;
  }
}
