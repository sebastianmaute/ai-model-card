import { createDb } from "@/db/client";
import { env } from "@/lib/env";
import { anchorHead, anchorSettings, type AnchorOutcome } from "@/services/anchors";
import { verifyHistory } from "@/services/integrity";
import { effectiveSettings } from "@/services/settings";
import { trustText } from "./trust-text";

const OUTCOMES: Readonly<Record<AnchorOutcome, string>> = {
  added: "proof added",
  current: "already has a proof",
  completed: "now names a Bitcoin block (compare its merkle root with a block explorer)",
  failed: "FAILED",
};

async function main(): Promise<void> {
  const { db, pool } = createDb(env().DATABASE_URL);
  try {
    const inForce = await effectiveSettings(db, env());
    const settings = anchorSettings(inForce, env());
    const isOn = settings.timestampUrl !== null || settings.blockchain !== null;
    const results = await anchorHead(db, settings);
    // An admin can switch the provider off at any time, so everything below still has to be checked.
    if (!isOn) {
      console.log(
        "No outside proofs are switched on. Choose a provider on the Settings page, or set TIMESTAMP_URL or BLOCKCHAIN_ANCHORING.",
      );
    } else if (results.length === 0) console.log("The history is empty, so there is nothing to prove yet.");
    for (const { seq, provider, outcome, reason } of results) {
      console.log(`Entry ${seq}, ${provider}: ${OUTCOMES[outcome]}${reason ? `. ${reason}` : ""}`);
    }
    // Proofs only help if someone notices that the history no longer matches them.
    const { entries, headHash, problems } = await verifyHistory(db, { timestampSigners: settings.timestampSigners });
    console.log(trustText(inForce.signers));
    console.log(`Newest entry: ${entries}:${headHash}`);
    for (const problem of problems) console.error(problem);
    const hasFailed = problems.length > 0 || results.some(({ outcome }) => outcome === "failed");
    process.exitCode = hasFailed ? 1 : 0;
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error("The proofs could not be added:", (error as { code?: string }).code ?? "unexpected error");
  process.exitCode = 1;
});
