import type { Severity } from "@/domain/vulnerabilities/finding";
import type { Lookup } from "@/domain/vulnerabilities/lookup";

/** What sources say about one vulnerability in one package. Several entries about the same one are joined. */
export type Advisory = Readonly<{
  /** The CVE number if there is one, otherwise the source's own ID. */
  id: string;
  /** Other IDs of the same vulnerability. */
  aliases: readonly string[];
  summary: string;
  severity: Severity;
  isExploited: boolean;
  isMalicious: boolean;
  fixedIn: readonly string[];
  /** The page of the source about it. Always starts with https://. */
  url: string;
}>;

/**
 * One entry for every lookup, by `lookupKey`. "unknown" means that the source cannot say anything about it,
 * and "refused" that it does not accept the question.
 */
export type SourceAnswer = ReadonlyMap<string, readonly Advisory[] | "unknown" | "refused">;

/** Where findings come from. A scanner import would be another one. */
export interface VulnerabilitySource {
  readonly name: string;
  /** Answers completely, or throws a `SourceError`. A partial answer would look like good news. */
  find(lookups: readonly Lookup[]): Promise<SourceAnswer>;
}

/** Names the service and what went wrong, but no contents, because it is printed and logged. */
export class SourceError extends Error {
  override name = "SourceError";
}
