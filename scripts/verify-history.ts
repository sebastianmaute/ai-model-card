import { createDb } from "@/db/client";
import type { ChainPosition } from "@/domain/chain";
import { env } from "@/lib/env";
import { verifyHistory } from "@/services/integrity";
import { effectiveSettings } from "@/services/settings";
import { trustText } from "./trust-text";

class UsageError extends Error {}

const USAGE = "Usage: pnpm verify-history [ENTRY], where ENTRY is the newest entry from saved output, such as 12:ab34…";

function savedEntry([text, ...rest]: readonly string[]): ChainPosition | undefined {
  if (text === undefined) return undefined;
  const [, seq, hash] = /^(\d{1,15}):([0-9a-f]{64})$/.exec(text) ?? [];
  if (!hash || rest.length > 0) throw new UsageError(USAGE);
  return { seq: Number(seq), hash };
}

async function main(): Promise<void> {
  const saved = savedEntry(process.argv.slice(2));
  const { db, pool } = createDb(env().DATABASE_URL);
  try {
    const { signers } = await effectiveSettings(db, env());
    const { entries, headHash, problems } = await verifyHistory(db, {
      timestampSigners: signers.value,
      saved,
    });
    console.log(`${entries} entries checked. Newest entry: ${entries}:${headHash}`);
    console.log(trustText(signers));
    for (const problem of problems) console.error(problem);
    console.log(problems.length === 0 ? "No problems were found." : `The history has ${problems.length} problems.`);
    process.exitCode = problems.length === 0 ? 0 : 1;
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  if (error instanceof UsageError) console.error(error.message);
  else console.error("The history could not be checked:", (error as { code?: string }).code ?? "unexpected error");
  process.exitCode = 1;
});
