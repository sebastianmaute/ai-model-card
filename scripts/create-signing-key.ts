import { generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { CURVE, fingerprintOf } from "@/evidence/signing";
import { env } from "@/lib/env";

const OWNER_ONLY = 0o600;

function main(): void {
  const file = env().EVIDENCE_KEY_FILE;
  if (file === "") throw new Error("Set EVIDENCE_KEY_FILE to the path of the new key file first.");
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: CURVE });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  try {
    // "wx" fails if the file exists. Losing the old key would make old packages hard to check.
    writeFileSync(file, pem, { flag: "wx", mode: OWNER_ONLY });
  } catch (error) {
    const { code } = error as { code?: string };
    throw new Error(code === "EEXIST" ? "The key file already exists." : `The key file cannot be written (${code}).`);
  }
  console.log(`The key was created. Give this fingerprint to those who check packages:\n${fingerprintOf(privateKey)}`);
}

try {
  main();
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
