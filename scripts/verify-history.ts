import { createDb } from "@/db/client";
import { env } from "@/lib/env";
import { verifyHistory } from "@/services/integrity";

async function main(): Promise<void> {
  const { db, pool } = createDb(env().DATABASE_URL);
  try {
    const { entries, headHash, problems } = await verifyHistory(db);
    console.log(`${entries} entries checked. Newest hash: ${headHash}`);
    for (const problem of problems) console.error(problem);
    console.log(problems.length === 0 ? "The history is intact." : `The history has ${problems.length} problems.`);
    process.exitCode = problems.length === 0 ? 0 : 1;
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error("The history could not be checked:", (error as { code?: string }).code ?? "unexpected error");
  process.exitCode = 1;
});
