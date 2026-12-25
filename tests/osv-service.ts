import type { Answer, Answering, ReceivedRequest } from "./http-server";

type Query = { package: { ecosystem: string; name: string }; version: string; page_token?: string };

/** What the stand-in for OSV and CISA knows. Tests can change it while it runs. */
export type OsvData = {
  /** IDs by "ecosystem name version". */
  packages: Record<string, string[]>;
  /** Advisories by ID. Those that are missing get a high severity and nothing else. */
  advisories: Record<string, object>;
  releases: string[];
  exploited: string[];
  /** Names of packages that make OSV refuse the whole request. */
  refused: string[];
  /** Results per page. */
  pageSize: number;
};

export const osvData = (over: Partial<OsvData> = {}): OsvData => ({
  packages: {},
  advisories: {},
  releases: ["Debian:12", "Ubuntu:22.04:LTS", "Alpine:v3.18"],
  exploited: ["CVE-1999-0001"],
  pageSize: 1_000,
  refused: [],
  ...over,
});

const json = (value: unknown): Answer => ({ body: JSON.stringify(value) });
export const queriesOf = ({ body }: ReceivedRequest): Query[] => JSON.parse(body.toString("utf8")).queries;

function idsFor({ package: { ecosystem, name }, version }: Query, data: OsvData): string[] {
  const isOldOpenssl = name === "openssl" && version.startsWith("1.0.0-");
  if (isOldOpenssl) return data.releases.includes(ecosystem) ? ["CVE-2000-0001"] : [];
  return data.packages[`${ecosystem} ${name} ${version}`] ?? [];
}

function resultFor(query: Query, data: OsvData): object {
  const ids = idsFor(query, data);
  const start = Number(query.page_token ?? 0);
  const end = start + data.pageSize;
  if (ids.length === 0) return {};
  const vulns = ids.slice(start, end).map((id) => ({ id, modified: "2026-01-01T00:00:00Z" }));
  return end < ids.length ? { vulns, next_page_token: String(end) } : { vulns };
}

/** Answers like OSV under /v1 and like CISA under /kev.json, as far as the app uses them. */
export const osvService =
  (data: OsvData): Answering =>
  (request) => {
    if (request.path === "/kev.json") return json({ vulnerabilities: data.exploited.map((cveID) => ({ cveID })) });
    const isRefused = request.path === "/v1/querybatch" && queriesOf(request).some(({ package: { name } }) => data.refused.includes(name));
    if (isRefused) return { status: 400, body: '{"code":3,"message":"Invalid query"}' };
    if (request.path === "/v1/querybatch") return json({ results: queriesOf(request).map((query) => resultFor(query, data)) });
    const id = decodeURIComponent(request.path.replace("/v1/vulns/", ""));
    return json({ id, summary: `Problem ${id}`, database_specific: { severity: "HIGH" }, ...data.advisories[id] });
  };

export const addressesOf = (url: string) => ({ osv: url, kev: `${url}/kev.json` });
