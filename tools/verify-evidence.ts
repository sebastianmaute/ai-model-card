// Checks an evidence package of the Model Card Registry without the registry itself.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { checkEvidence, type Finding } from "@/evidence/check";
import { splitCertificates } from "@/evidence/certificate";
import { isSignerChecked, type CheckOptions } from "@/evidence/findings";

const USAGE =
  "Usage: node verify-evidence.mjs FILE [--key FINGERPRINT] [--ca CA.pem --signer NAME] [--timestamp-cert FINGERPRINT]...";
const MARKS: Readonly<Record<Finding["result"], string>> = { passed: "OK    ", failed: "FAILED", note: "NOTE  " };

function parseFile(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function conclusionOf(findings: readonly Finding[], isSignerKnown: boolean): { text: string; exitCode: number } {
  if (findings.some(({ result }) => result === "failed")) return { text: "Do not rely on this package.", exitCode: 1 };
  if (!isSignerKnown) {
    return { text: "The package fits together, but anyone could have signed it. Check the signer with --key, or with --ca and --signer.", exitCode: 2 };
  }
  return { text: "All checks passed. Please read the notes.", exitCode: 0 };
}

function readCa(path: string): string[] {
  try {
    const certificates = splitCertificates(readFileSync(path, "utf8"));
    if (certificates.length > 0) return certificates;
  } catch {
    // The same message as for a file without certificates follows.
  }
  throw new Error("The CA file cannot be read, or contains no certificate in PEM format.");
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      key: { type: "string" },
      ca: { type: "string" },
      signer: { type: "string" },
      "timestamp-cert": { type: "string", multiple: true },
    },
  });
  if (positionals.length !== 1 || (values.ca === undefined) !== (values.signer === undefined)) throw new Error(USAGE);
  const file = parseFile(readFileSync(positionals[0], "utf8"));
  const options: CheckOptions = {
    fingerprint: values.key,
    ca: values.ca === undefined ? undefined : readCa(values.ca),
    signer: values.signer,
    timestampSigners: values["timestamp-cert"],
  };
  const findings = await checkEvidence(file, options);
  for (const { result, text } of findings) console.log(`${MARKS[result]} ${text}`);
  const { text, exitCode } = conclusionOf(findings, isSignerChecked(options));
  console.log(`\n${text}`);
  process.exitCode = exitCode;
}

main().catch((error: unknown) => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
