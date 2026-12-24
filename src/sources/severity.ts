import { Cvss2, Cvss3P0, Cvss3P1, Cvss4P0 } from "ae-cvss-calculator";
import { highestSeverity, type Severity } from "@/domain/vulnerabilities/finding";
import { fieldsOf, listOf, textOf } from "@/lib/json-fields";

const WORDS: Readonly<Record<string, Severity>> = {
  critical: "critical",
  high: "high",
  moderate: "medium",
  medium: "medium",
  low: "low",
  negligible: "low",
};
const wordOf = (value: unknown): Severity[] => {
  const word = textOf(value).toLowerCase();
  return Object.hasOwn(WORDS, word) ? [WORDS[word]] : [];
};

function scoreOf(vector: string): number {
  try {
    if (vector.startsWith("CVSS:3.1/")) return new Cvss3P1(vector).calculateScores().overall;
    if (vector.startsWith("CVSS:3.0/")) return new Cvss3P0(vector).calculateScores().overall;
    if (vector.startsWith("CVSS:4.0/")) return new Cvss4P0(vector).calculateScores().overall;
    return vector.startsWith("AV:") ? new Cvss2(vector).calculateScores().overall : 0;
  } catch {
    return 0;
  }
}

function severityOfScore(score: number): Severity {
  if (score >= 9) return "critical";
  if (score >= 7) return "high";
  if (score >= 4) return "medium";
  // Damaged vectors also have the score 0, so it says nothing.
  return score > 0 ? "low" : "unknown";
}

/** The highest severity that any of the advisories states, or else the one that follows from their CVSS vectors. */
export function severityOf(advisories: readonly unknown[]): Severity {
  const documents = advisories.map(fieldsOf);
  const ratings = documents.flatMap(({ severity }) => listOf(severity).map(fieldsOf));
  const stated = [
    ...documents.flatMap(({ database_specific }) => wordOf(fieldsOf(database_specific).severity)),
    ...ratings.flatMap(({ type, score }) => (type === "Ubuntu" ? wordOf(score) : [])),
  ];
  if (stated.length > 0) return highestSeverity(stated);
  const vectors = ratings.filter(({ type }) => type !== "Ubuntu").map(({ score }) => textOf(score));
  return highestSeverity(vectors.map((vector) => severityOfScore(scoreOf(vector))));
}
