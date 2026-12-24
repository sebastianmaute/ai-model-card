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

/** Characters that could move the cursor, hide text, reverse it or begin a new line. */
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu;
const printable = (text: string): string => text.replaceAll(CONTROL, " ").replaceAll(/ {2,}/g, " ");

// All text goes through `printable`, because parts of it come from a file that anyone may have written.
export const passed = (text: string): Finding => ({ result: "passed", text: printable(text) });
export const failed = (text: string): Finding => ({ result: "failed", text: printable(text) });
export const note = (text: string): Finding => ({ result: "note", text: printable(text) });

/** Marks where text from the file starts and ends, so that it cannot be taken for a result of this check. */
export const quoted = (text: string | null): string => JSON.stringify(text ?? "");

const hexOf = (fingerprint: string): string => fingerprint.toLowerCase().replaceAll(/[^0-9a-f]/g, "");

export const isSameFingerprint = (expected: string, actual: string): boolean => hexOf(expected) === actual;

/** By the key's fingerprint, or by a certificate with an expected name from an expected CA. */
export const isSignerChecked = ({ fingerprint, ca, signer }: CheckOptions): boolean =>
  fingerprint !== undefined || (ca !== undefined && signer !== undefined);
