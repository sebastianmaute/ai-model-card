import { z } from "zod";
import { lookupKey, type Lookup } from "@/domain/vulnerabilities/lookup";
import { fieldsOf } from "@/lib/json-fields";
import { advisoriesOf, isId, readAdvisory, type OsvAdvisory } from "./advisory";
import { KEV_ADDRESS, readExploited } from "./kev";
import { RETRY_DELAYS, requestJson, unreadable, type RetryDelays } from "./request";
import type { SourceAnswer, VulnerabilitySource } from "./source";

const SERVICE = "OSV";
/** OSV allows 1,000. */
const BATCH_SIZE = 500;
const MAX_ROUNDS = 100;
const PARALLEL_REQUESTS = 8;

const batchAnswer = z.object({
  results: z.array(
    z.object({
      vulns: z.array(z.object({ id: z.string().refine(isId) })).optional(),
      next_page_token: z.string().optional(),
    }),
  ),
});

type Addresses = Readonly<{ osv: string; kev: string }>;
type Question = Readonly<{ lookup: Lookup; page?: string }>;
type Ask = (path: string, init?: RequestInit) => Promise<unknown>;

const chunksOf = <T>(list: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, index) => list.slice(index * size, (index + 1) * size));

/** Nothing else about a package may leave the network, so the fields are listed one by one. */
const queryOf = ({ lookup: { ecosystem, name, version }, page }: Question) => ({
  package: { ecosystem, name },
  version,
  ...(page === undefined ? {} : { page_token: page }),
});

/** Adds the advisory IDs of one batch to `found`, and returns the questions that have another page. */
async function askBatch(ask: Ask, questions: readonly Question[], found: Map<string, Set<string>>): Promise<Question[]> {
  const answer = batchAnswer.safeParse(
    await ask("/v1/querybatch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ queries: questions.map(queryOf) }),
    }),
  );
  if (!answer.success || answer.data.results.length !== questions.length) throw unreadable(SERVICE);
  return answer.data.results.flatMap(({ vulns = [], next_page_token: page }, index) => {
    const { lookup } = questions[index];
    const key = lookupKey(lookup);
    found.set(key, new Set([...(found.get(key) ?? []), ...vulns.map(({ id }) => id)]));
    return page ? [{ lookup, page }] : [];
  });
}

async function findIds(ask: Ask, lookups: readonly Lookup[]): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  const found = new Map<string, Set<string>>();
  let questions: Question[] = lookups.map((lookup) => ({ lookup }));
  for (let round = 0; questions.length > 0; round += 1) {
    if (round === MAX_ROUNDS) throw unreadable(SERVICE);
    const next: Question[] = [];
    for (const batch of chunksOf(questions, BATCH_SIZE)) next.push(...(await askBatch(ask, batch, found)));
    questions = next;
  }
  return found;
}

async function readAdvisories(ask: Ask, ids: readonly string[]): Promise<ReadonlyMap<string, OsvAdvisory>> {
  const waiting = [...ids];
  const advisories = new Map<string, OsvAdvisory>();
  async function work(): Promise<void> {
    for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
      const document = fieldsOf(await ask(`/v1/vulns/${encodeURIComponent(id)}`));
      if (document.id !== id) throw unreadable(SERVICE);
      advisories.set(id, readAdvisory(id, document));
    }
  }
  await Promise.all(Array.from({ length: PARALLEL_REQUESTS }, work));
  return advisories;
}

/** Package types with releases, such as "Debian:12". */
const isLinux = ({ ecosystem }: Lookup): boolean => ecosystem.includes(":");

/**
 * OSV answers releases that it does not know with "nothing found", which would look like good news.
 * This version of openssl has vulnerabilities in every release that OSV does know.
 */
const releaseTest = (ecosystem: string): Lookup => ({
  ecosystem,
  name: "openssl",
  version: ecosystem.startsWith("Alpine") ? "1.0.0-r0" : "1.0.0-1",
});

/** OSV tells "Lodash" and "lodash" apart in these, and answers the wrong one with "nothing found". */
const CASE_SENSITIVE = ["npm", "Go", "RubyGems"];

/** Files and people do not always write names as OSV does, and most of the real ones are in lower case. */
const spellingsOf = (lookup: Lookup): Lookup[] =>
  CASE_SENSITIVE.includes(lookup.ecosystem) ? distinct([lookup, { ...lookup, name: lookup.name.toLowerCase() }]) : [lookup];

const distinct = (lookups: readonly Lookup[]): Lookup[] => [
  ...new Map(lookups.map((lookup) => [lookupKey(lookup), lookup])).values(),
];

async function find(lookups: readonly Lookup[], addresses: Addresses, delays: RetryDelays): Promise<SourceAnswer> {
  const wanted = distinct(lookups);
  if (wanted.length === 0) return new Map();
  const ask: Ask = (path, init = {}) => requestJson(SERVICE, `${addresses.osv}${path}`, init, delays);
  const tests = [...new Set(wanted.filter(isLinux).map(({ ecosystem }) => ecosystem))].map(releaseTest);
  const found = await findIds(ask, distinct([...wanted.flatMap(spellingsOf), ...tests]));
  const idsFor = (lookup: Lookup): string[] => [
    ...new Set(spellingsOf(lookup).flatMap((spelling) => [...(found.get(lookupKey(spelling)) ?? [])])),
  ];
  const unknownReleases = new Set(tests.filter((test) => idsFor(test).length === 0).map(({ ecosystem }) => ecosystem));
  const advisories = await readAdvisories(ask, [...new Set(wanted.flatMap(idsFor))]);
  const exploited = await readExploited(addresses.kev, delays);
  return new Map(
    wanted.map((lookup) => {
      const list = idsFor(lookup).flatMap((id) => advisories.get(id) ?? []);
      return [
        lookupKey(lookup),
        unknownReleases.has(lookup.ecosystem) ? "unknown" : advisoriesOf(list, lookup, exploited),
      ] as const;
    }),
  );
}

export const OSV_ADDRESSES: Addresses = { osv: "https://api.osv.dev", kev: KEV_ADDRESS };

/** Asks OSV.dev about packages, and CISA about which vulnerabilities are being exploited. */
export const osvSource = (
  addresses: Addresses = OSV_ADDRESSES,
  delays: RetryDelays = RETRY_DELAYS,
): VulnerabilitySource => ({ name: SERVICE, find: (lookups) => find(lookups, addresses, delays) });
