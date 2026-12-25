import type { EffectiveSettings } from "@/services/settings";

/** Printed by the commands, because whoever controls the database could also change whom the app trusts. */
export function trustText({ value, isFromServer }: EffectiveSettings["signers"]): string {
  if (value === null) return "No trusted certificates are chosen, so timestamps of any signer are accepted.";
  const place = isFromServer ? "set on the server" : "set in the app";
  return `Trusted timestamp certificates (${place}): ${value.join(", ") || "none"}`;
}
