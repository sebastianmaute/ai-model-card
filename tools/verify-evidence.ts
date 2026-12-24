// Checks an evidence package of the Model Card Registry without the registry itself.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { checkEvidence, type Finding } from "@/evidence/check";

const USAGE = "Usage: node verify-evidence.mjs FILE [--key FINGERPRINT] [--timestamp-cert FINGERPRINT]...";
const MARKS: Readonly<Record<Finding["result"], string>> = { passed: "OK    ", failed: "FAILED", note: "NOTE  " };

function parseFile(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function conclusionOf(findings: readonly Finding[], isSignerChecked: boolean): { text: string; exitCode: number } {
  if (findings.some(({ result }) => result === "failed")) return { text: "Do not rely on this package.", exitCode: 1 };
  if (!isSignerChecked) {
    return { text: "The package fits together, but anyone could have signed it. Check the signer with --key.", exitCode: 2 };
  }
  return { text: "All checks passed. Please read the notes.", exitCode: 0 };
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { key: { type: "string" }, "timestamp-cert": { type: "string", multiple: true } },
  });
  if (positionals.length !== 1) throw new Error(USAGE);
  const file = parseFile(readFileSync(positionals[0], "utf8"));
  const findings = await checkEvidence(file, {
    fingerprint: values.key,
    timestampSigners: values["timestamp-cert"],
  });
  for (const { result, text } of findings) console.log(`${MARKS[result]} ${text}`);
  const { text, exitCode } = conclusionOf(findings, values.key !== undefined);
  console.log(`\n${text}`);
  process.exitCode = exitCode;
}

main().catch((error: unknown) => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
