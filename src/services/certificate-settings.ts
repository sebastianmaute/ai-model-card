import type { KeyObject } from "node:crypto";
import type { Db } from "@/db/client";
import { ValidationFailed } from "@/domain/errors";
import type { Actor } from "@/domain/lifecycle";
import { CertificateError, checkCertificates } from "@/evidence/certificate";
import { formatDate } from "@/lib/dates";
import { changeSettings, refuseIfOnServer, requireAdmin, type ServerSettings } from "./settings";

export const EXPIRY_WARNING_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** What to tell admins and approvers about the end of a certificate, if it is near. */
export function expiryWarning(expires: Date, now: Date): string | null {
  const date = formatDate(expires.toISOString().slice(0, 10));
  if (expires < now) return `The certificate has expired on ${date}, so no evidence packages can be made. An admin has to replace it.`;
  if (expires.getTime() - now.getTime() > EXPIRY_WARNING_DAYS * DAY_MS) return null;
  return `The certificate expires on ${date}. An admin has to replace it before then, or no evidence packages can be made.`;
}

function readUpload(text: string, key: KeyObject): string[] {
  try {
    return checkCertificates(text, key, new Date());
  } catch (error) {
    if (error instanceof CertificateError) throw new ValidationFailed({ file: error.message });
    throw error;
  }
}

/** Stores the CA's answer: the certificate for the signing key, and those between it and the CA. */
export async function saveCertificate(
  db: Db,
  actor: Actor,
  text: string,
  key: KeyObject,
  server: ServerSettings,
): Promise<void> {
  requireAdmin(actor);
  refuseIfOnServer(server.EVIDENCE_CERTIFICATE_FILE !== "");
  const certificates = readUpload(text, key);
  await changeSettings(db, actor, (current) => ({ ...current, certificates }));
}

/** Packages are signed without a certificate from now on. */
export async function removeCertificate(db: Db, actor: Actor, server: ServerSettings): Promise<void> {
  requireAdmin(actor);
  refuseIfOnServer(server.EVIDENCE_CERTIFICATE_FILE !== "");
  await changeSettings(db, actor, (current) => ({ ...current, certificates: [] }));
}
