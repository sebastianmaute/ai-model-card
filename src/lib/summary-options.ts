import { env } from "@/lib/env";
import type { SummaryOptions } from "@/services/finding-queries";

/** What pages need to say whether vulnerabilities are checked. */
export const summaryOptions = (): SummaryOptions => ({
  isSwitchedOn: env().VULNERABILITY_SOURCE !== "off",
  now: new Date(),
});
