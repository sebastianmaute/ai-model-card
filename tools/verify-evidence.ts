// Checks an evidence package of the Model Card Registry without the registry itself.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { checkEvidence, type Finding } from "@/evidence/check";

const USAGE = "Usage: node verify-evidence.mjs FILE [--key FINGERPRINT]";
const MARKS: Readonly<Record<Finding["result"], string>> = { passed: "OK    ", failed: "FAILED", note: "NOTE  " };

function parseFile(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { key: { type: "string" } } });
  if (positionals.length !== 1) throw new Error(USAGE);
  const file = parseFile(readFileSync(positionals[0], "utf8"));
  const findings = await checkEvidence(file, { fingerprint: values.key });
  for (const { result, text } of findings) console.log(`${MARKS[result]} ${text}`);
  const hasFailed = findings.some(({ result }) => result === "failed");
  console.log(hasFailed ? "\nDo not rely on this package." : "\nAll checks passed. Please read the notes.");
  process.exitCode = hasFailed ? 1 : 0;
}

main().catch((error: unknown) => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
