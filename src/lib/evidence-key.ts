import type { KeyObject } from "node:crypto";
import { readCertificates } from "@/evidence/certificate";
import { readSigningKey } from "@/evidence/signing";
import { requestFromSigner } from "@/services/anchors";
import type { Signer } from "@/services/evidence";
import { env } from "./env";

let cached: KeyObject | undefined;

/** The key that signs evidence packages, or null if this installation does not offer them. */
export function evidenceKey(): KeyObject | null {
  const { EVIDENCE_KEY_FILE } = env();
  if (EVIDENCE_KEY_FILE === "") return null;
  cached ??= readSigningKey(EVIDENCE_KEY_FILE);
  return cached;
}

/** The key together with its optional certificates. Read when a package is made, so that a renewed one is used at once. */
export function evidenceSigner(): Signer | null {
  const key = evidenceKey();
  if (key === null) return null;
  const { EVIDENCE_CERTIFICATE_FILE, TIMESTAMP_URL, TIMESTAMP_CERTIFICATES } = env();
  const certificates = EVIDENCE_CERTIFICATE_FILE === "" ? [] : readCertificates(EVIDENCE_CERTIFICATE_FILE, key);
  // Without a certificate nothing expires, so the app does not need to contact anyone.
  const needsTimestamp = certificates.length > 0 && TIMESTAMP_URL !== "";
  return {
    key,
    certificates,
    timestamp: needsTimestamp ? (signature) => requestFromSigner(TIMESTAMP_URL, signature, TIMESTAMP_CERTIFICATES) : null,
  };
}
