import { parseArgs } from "node:util";
import { createDb } from "@/db/client";
import { env } from "@/lib/env";
import { checkVulnerabilities } from "@/services/vulnerability-check";
import { OSV_ADDRESSES, osvSource } from "@/sources/osv";

class UsageError extends Error {}

const USAGE =
  "Usage: pnpm check-vulnerabilities [--osv ADDRESS] [--cisa ADDRESS]\n" +
  "The addresses are only needed for a mirror of api.osv.dev or of CISA's list of exploited vulnerabilities.";

function addressesFrom(args: readonly string[]): typeof OSV_ADDRESSES {
  try {
    const { values } = parseArgs({ args: [...args], options: { osv: { type: "string" }, cisa: { type: "string" } } });
    return { osv: values.osv ?? OSV_ADDRESSES.osv, kev: values.cisa ?? OSV_ADDRESSES.kev };
  } catch {
    throw new UsageError(USAGE);
  }
}

const counted = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

async function main(): Promise<void> {
  const addresses = addressesFrom(process.argv.slice(2));
  const { VULNERABILITY_SOURCE, VULNERABILITY_PRIVATE_PACKAGES, DATABASE_URL } = env();
  if (VULNERABILITY_SOURCE === "off") {
    console.log(
      "Vulnerability checks are switched off, so nothing was sent. Set VULNERABILITY_SOURCE=osv to ask OSV.dev " +
        "about the packages of all versions.",
    );
    return;
  }
  const { db, pool } = createDb(DATABASE_URL);
  try {
    const settings = { privatePackages: VULNERABILITY_PRIVATE_PACKAGES };
    const { versions, findings, refused, problems } = await checkVulnerabilities(db, osvSource(addresses), settings);
    for (const problem of problems) console.error(problem);
    if (problems.length > 0) console.error("Nothing was changed. Earlier findings stay as they are.");
    else console.log(`${counted(versions, "version")} checked, ${counted(findings, "finding")}.`);
    if (refused.length > 0) console.log(`OSV refused these packages, so they count as not checked: ${refused.join(", ")}`);
    process.exitCode = problems.length === 0 ? 0 : 1;
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  if (error instanceof UsageError) console.error(error.message);
  else console.error("The check failed:", (error as { code?: string }).code ?? "unexpected error");
  process.exitCode = 1;
});
