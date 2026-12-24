import type { KeyObject } from "node:crypto";
import { readSigningKey } from "@/evidence/signing";
import { env } from "./env";

let cached: KeyObject | undefined;

/** The key that signs evidence packages, or null if this installation does not offer them. */
export function evidenceKey(): KeyObject | null {
  const { EVIDENCE_KEY_FILE } = env();
  if (EVIDENCE_KEY_FILE === "") return null;
  cached ??= readSigningKey(EVIDENCE_KEY_FILE);
  return cached;
}
