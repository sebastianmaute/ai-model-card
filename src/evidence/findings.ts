import type { Timestamp } from "@/anchors/rfc3161";
import { printable } from "@/domain/plain-text";

/** A "note" is something the reader has to know or do, because the file alone cannot prove it. */
export type Finding = Readonly<{ result: "passed" | "failed" | "note"; text: string }>;

export type CheckOptions = Readonly<{
  /** The fingerprint of the key that is expected to have signed. */
  fingerprint?: string;
  /** Certificates (PEM) of the CAs that may confirm who signed. Only used together with `signer`. */
  ca?: readonly string[];
  /** The name that must be in the signer's certificate, because a CA certifies many others too. */
  signer?: string;
  /** The only certificates that timestamps may have. Empty if any may. */
  timestampSigners?: readonly string[];
  now?: Date;
}>;

// All text goes through `printable`, because parts of it come from a file that anyone may have written.
export const passed = (text: string): Finding => ({ result: "passed", text: printable(text) });
export const failed = (text: string): Finding => ({ result: "failed", text: printable(text) });
export const note = (text: string): Finding => ({ result: "note", text: printable(text) });

/** Marks where text from the file starts and ends, so that it cannot be taken for a result of this check. */
export const quoted = (text: string | null): string => JSON.stringify(text ?? "");

const hexOf = (fingerprint: string): string => fingerprint.toLowerCase().replaceAll(/[^0-9a-f]/g, "");

export const isSameFingerprint = (expected: string, actual: string): boolean => hexOf(expected) === actual;

/** Whether the signer of a timestamp is an expected one. Without expectations, the reader has to compare it. */
export const signerFinding = (
  { signer, issuer, fingerprint }: Timestamp,
  signers: readonly string[],
): Finding => {
  if (signers.length === 0) {
    return note(
      `Anyone could give their certificate that name. If it matters, check the certificate of ${quoted(signer)} ` +
        `(issued by ${quoted(issuer)}) with the SHA-256 fingerprint ${fingerprint}.`,
    );
  }
  return signers.some((known) => isSameFingerprint(known, fingerprint))
    ? passed("The timestamp was signed with an expected certificate.")
    : failed(`The timestamp was signed with an unexpected certificate: ${fingerprint}.`);
};

/** By the key's fingerprint, or by a certificate with an expected name from an expected CA. */
export const isSignerChecked = ({ fingerprint, ca, signer }: CheckOptions): boolean =>
  fingerprint !== undefined || (ca !== undefined && signer !== undefined);
