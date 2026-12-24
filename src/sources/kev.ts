import { z } from "zod";
import { requestJson, unreadable, type RetryDelays } from "./request";

const SERVICE = "CISA";
export const KEV_ADDRESS = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";

// An empty list would mean that nothing is exploited any more, which is far less likely than a mistake.
const list = z.object({ vulnerabilities: z.array(z.object({ cveID: z.string() })).min(1) });

/** The CVE numbers that CISA lists as exploited. The whole list is downloaded, so CISA learns nothing about packages. */
export async function readExploited(url: string, delays: RetryDelays): Promise<ReadonlySet<string>> {
  const result = list.safeParse(await requestJson(SERVICE, url, {}, delays));
  if (!result.success) throw unreadable(SERVICE);
  return new Set(result.data.vulnerabilities.map(({ cveID }) => cveID));
}
