import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, onTestFinished, test } from "vitest";
import { lookupKey, type Lookup } from "@/domain/vulnerabilities/lookup";
import { osvSource } from "@/sources/osv";
import { requestJson } from "@/sources/request";
import { SourceError, type Advisory } from "@/sources/source";
import { startServer } from "../local-server";
import { addressesOf, osvData, osvService, queriesOf, type OsvData } from "../osv-service";
import type { Answer, ReceivedRequest } from "../http-server";

const torch: Lookup = { ecosystem: "PyPI", name: "torch", version: "2.0.0" };
const openssl: Lookup = { ecosystem: "Debian:12", name: "openssl", version: "3.0.11-1" };

/** `disturb` can answer instead of the stand-in. */
async function start(data: Partial<OsvData>, disturb: (request: ReceivedRequest, number: number) => Answer | null = () => null) {
  const service = osvService(osvData(data));
  let number = 0;
  const { url, requests } = await startServer((request) => disturb(request, ++number) ?? service(request));
  return { source: osvSource(addressesOf(url), [0, 0]), requests };
}

async function advisoriesFor(lookup: Lookup, data: Partial<OsvData>): Promise<readonly Advisory[]> {
  const { source } = await start(data);
  const found = (await source.find([lookup])).get(lookupKey(lookup));
  if (!found || typeof found === "string") throw new Error("expected an answer");
  return found;
}
const forTorch = (advisories: Record<string, object>, over: Partial<OsvData> = {}) =>
  advisoriesFor(torch, { packages: { "PyPI torch 2.0.0": Object.keys(advisories) }, advisories, ...over });

test("only ecosystem, name and version are sent", async () => {
  const { source, requests } = await start({ packages: { "PyPI torch 2.0.0": ["GHSA-1"] } });
  await source.find([{ ...torch, secret: "x" } as Lookup, openssl, torch]);
  const sent = requests.map(({ method, path, body }) => [method, path, body.toString("utf8")]);
  expect(sent.toSorted()).toEqual([
    ["GET", "/kev.json", ""],
    ["GET", "/v1/vulns/GHSA-1", ""],
    [
      "POST",
      "/v1/querybatch",
      JSON.stringify({
        queries: [
          { package: { ecosystem: "PyPI", name: "torch" }, version: "2.0.0" },
          { package: { ecosystem: "Debian:12", name: "openssl" }, version: "3.0.11-1" },
          { package: { ecosystem: "Debian:12", name: "openssl" }, version: "1.0.0-1" },
        ],
      }),
    ],
  ]);
  const general = ["accept", "accept-encoding", "accept-language", "connection", "host", "sec-fetch-mode", "user-agent"];
  for (const { headers, method } of requests) {
    const expected = method === "POST" ? [...general, "content-length", "content-type"] : general;
    expect(Object.keys(headers).toSorted()).toEqual(expected.toSorted());
    expect(headers["user-agent"]).toBe("node");
  }
});

test("without anything to look up, nobody is contacted", async () => {
  const { source, requests } = await start({});
  expect((await source.find([])).size).toBe(0);
  expect(requests).toEqual([]);
});

test("many lookups are split into batches, and every page is read", async () => {
  const many = Array.from({ length: 1_201 }, (_, i) => ({ ecosystem: "npm", name: `p${i}`, version: "1" }));
  const { source, requests } = await start({ packages: { "npm p7 1": ["A-1", "A-2", "A-3"] }, pageSize: 1 });
  const answer = await source.find(many);
  expect(answer.size).toBe(1_201);
  const found = answer.get(lookupKey(many[7]));
  expect(typeof found !== "string" && found?.map(({ id }) => id).toSorted()).toEqual(["A-1", "A-2", "A-3"]);
  const sizes = requests.filter(({ path }) => path === "/v1/querybatch").map((request) => queriesOf(request).length);
  expect(sizes.toSorted((a, b) => b - a)).toEqual([500, 500, 201, 1, 1]);
});

test.each([
  ["npm", "Lodash", "lodash"],
  ["npm", "Haraka", "Haraka"],
  ["RubyGems", "Rack", "rack"],
  ["Go", "GitHub.com/gin-gonic/gin", "github.com/gin-gonic/gin"],
  ["Go", "github.com/BurntSushi/toml", "github.com/BurntSushi/toml"],
])("%s package %s is found although the source only knows %s", async (ecosystem, name, known) => {
  const { source } = await start({ packages: { [`${ecosystem} ${known} 1.0.0`]: ["GHSA-1"] } });
  const lookup = { ecosystem, name, version: "1.0.0" };
  const answer = await source.find([lookup]);
  expect([...answer.keys()]).toEqual([lookupKey(lookup)]);
  expect(answer.get(lookupKey(lookup))).toMatchObject([{ id: "GHSA-1" }]);
});

test("an advisory listed under both spellings is one entry, and each spelling asked about gets an answer", async () => {
  const names = ["Lodash", "lodash"];
  const lookups = names.map((name) => ({ ecosystem: "npm", name, version: "1.0.0" }));
  const { source } = await start({ packages: { "npm Lodash 1.0.0": ["GHSA-1"], "npm lodash 1.0.0": ["GHSA-1", "GHSA-2"] } });
  const answer = await source.find(lookups);
  expect(answer.size).toBe(2);
  for (const lookup of lookups) expect(answer.get(lookupKey(lookup))).toHaveLength(2);
});

test("a Linux release that the source does not know is unknown, not clean", async () => {
  const mantic = { ...openssl, ecosystem: "Ubuntu:23.10" };
  const { source } = await start({ packages: { "Debian:12 openssl 3.0.11-1": ["DEBIAN-CVE-1"] } });
  const answer = await source.find([mantic, openssl, { ...openssl, name: "bash" }]);
  expect(answer.get(lookupKey(mantic))).toBe("unknown");
  expect(answer.get(lookupKey(openssl))).toHaveLength(1);
  expect(answer.get(lookupKey({ ...openssl, name: "bash" }))).toEqual([]);
  expect(answer.size).toBe(3);
});

describe("advisories", () => {
  test("those about the same vulnerability become one, named by its CVE number", async () => {
    const found = await forTorch({
      "GHSA-1": { aliases: ["CVE-2024-1"], database_specific: { severity: "MODERATE" }, summary: "From GitHub" },
      "PYSEC-1": { aliases: ["CVE-2024-1"], database_specific: {}, summary: undefined, details: "Long\n\ntext" },
    });
    expect(found).toEqual([
      {
        id: "CVE-2024-1",
        aliases: ["GHSA-1", "PYSEC-1"],
        summary: "From GitHub",
        severity: "medium",
        isExploited: false,
        isMalicious: false,
        fixedIn: [],
        url: "https://osv.dev/vulnerability/GHSA-1",
      },
    ]);
  });

  test("withdrawn ones are left out", async () =>
    expect(await forTorch({ "GHSA-1": { withdrawn: "2024-01-01T00:00:00Z" } })).toEqual([]));

  test("exploited and malicious", async () => {
    const found = await forTorch(
      { "GHSA-1": { aliases: ["CVE-1"] }, "MAL-1": {}, "GHSA-3": { upstream: ["CVE-3", "CVE-4"] } },
      { exploited: ["CVE-1", "CVE-4"] },
    );
    expect(found.map(({ id, isExploited, isMalicious }) => [id, isExploited, isMalicious])).toEqual([
      ["CVE-1", true, false],
      ["MAL-1", false, true],
      ["GHSA-3", true, false],
    ]);
  });

  test("fixed versions of this package only, at most five", async () => {
    const range = (type: string, ...fixed: string[]) => ({ type, events: [{ introduced: "0" }, ...fixed.map((f) => ({ fixed: f }))] });
    const [advisory] = await forTorch({
      "GHSA-1": {
        affected: [
          { package: { ecosystem: "PyPI", name: "Torch" }, ranges: [range("ECOSYSTEM", "2.1", "2.2"), range("GIT", "abc")] },
          { package: { ecosystem: "PyPI", name: "other" }, ranges: [range("ECOSYSTEM", "9")] },
          { package: { ecosystem: "npm", name: "torch" }, ranges: [range("SEMVER", "8")] },
          { package: { ecosystem: "PyPI", name: "torch" }, ranges: [range("ECOSYSTEM", "2.1", "3", "4", "5", "6")] },
        ],
      },
    });
    expect(advisory.fixedIn).toEqual(["2.1", "2.2", "3", "4", "5"]);
  });

  test("hostile texts", async () => {
    const [advisory] = await forTorch({
      "GHSA-1": {
        aliases: ["CVE-1\u001b[2J", 5, "x".repeat(500)],
        summary: `a\u0000b\u202ec\nd ${"x".repeat(1_000_000)}`,
        references: [{ type: "WEB", url: "javascript:alert(1)" }],
        affected: [null, "x", { package: null, ranges: [{ events: "x" }] }],
      },
    });
    expect(advisory.id).toBe("GHSA-1");
    expect(advisory.aliases).toEqual([]);
    expect(advisory.summary.startsWith("ab c d xxx")).toBe(true);
    expect(advisory.summary).toHaveLength(500);
    expect(advisory.url).toBe("https://osv.dev/vulnerability/GHSA-1");
  });

  test("without a summary, the start of the details is used", async () => {
    const [advisory] = await forTorch({ "GHSA-1": { summary: undefined, details: "Line 1\nLine 2" } });
    expect(advisory.summary).toBe("Line 1 Line 2");
  });
});

describe("failures", () => {
  const data = { packages: { "PyPI torch 2.0.0": ["GHSA-1"] } };
  const failing = async (disturb: Parameters<typeof start>[1]) => {
    const { source } = await start(data, disturb);
    return source.find([torch]).then(
      () => "answered",
      (error: unknown) => (error instanceof SourceError ? error.message : error),
    );
  };
  const only = (path: string, answer: Answer) => (request: ReceivedRequest) => (request.path === path ? answer : null);

  test("a short failure is repeated", async () => {
    let failures = 0;
    for (const status of [500, 503, 429]) {
      failures = 0;
      const twice = (request: ReceivedRequest) => (request.path === "/v1/querybatch" && ++failures <= 2 ? { status } : null);
      expect(await failing(twice)).toBe("answered");
    }
  });

  test.each<[string, Parameters<typeof start>[1], string]>([
    ["always 500", only("/v1/querybatch", { status: 500 }), "OSV answered with status 500."],
    ["refused", only("/v1/querybatch", { status: 400, body: "private text" }), "OSV answered with status 400."],
    ["cut off", only("/v1/querybatch", { body: '{"results":[{' }), "OSV gave an answer that cannot be read."],
    ["missing result", only("/v1/querybatch", { body: '{"results":[]}' }), "OSV gave an answer that cannot be read."],
    ["other content", only("/v1/querybatch", { body: "<html>" }), "OSV gave an answer that cannot be read."],
    ["advisory missing", only("/v1/vulns/GHSA-1", { status: 404 }), "OSV answered with status 404."],
    ["another advisory", only("/v1/vulns/GHSA-1", { body: '{"id":"GHSA-2"}' }), "OSV gave an answer that cannot be read."],
    ["CISA down", only("/kev.json", { status: 503 }), "CISA answered with status 503."],
    ["CISA without list", only("/kev.json", { body: "{}" }), "CISA gave an answer that cannot be read."],
    ["CISA with empty list", only("/kev.json", { body: '{"vulnerabilities":[]}' }), "CISA gave an answer that cannot be read."],
  ])("%s", async (_name, disturb, message) => expect(await failing(disturb)).toBe(message));

  test("pages without an end", async () => {
    const endless = { body: JSON.stringify({ results: [{ vulns: [{ id: "GHSA-1" }], next_page_token: "x" }] }) };
    expect(await failing(only("/v1/querybatch", endless))).toBe("OSV gave an answer that cannot be read.");
  });

  test("a dropped connection is repeated", async () => {
    let requests = 0;
    const server = createServer((request, response) => {
      requests += 1;
      if (requests === 1) request.socket.destroy();
      else response.end("{}");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    onTestFinished(() => void server.close());
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect(await requestJson("OSV", url, {}, [0])).toEqual({});
    expect(requests).toBe(2);
  });

  test("nobody there", async () => {
    const source = osvSource({ osv: "http://127.0.0.1:9", kev: "http://127.0.0.1:9" }, [0, 0]);
    await expect(source.find([torch])).rejects.toThrow(/^(OSV|CISA) could not be reached\.$/);
  });
});

describe("a package that the source refuses", () => {
  const python = (name: string): Lookup => ({ ecosystem: "PyPI", name, version: "1" });
  const many = Array.from({ length: 600 }, (_, i) => python(`p${i}`));

  test("does not stop the check of the others", async () => {
    const { source, requests } = await start({ packages: { "PyPI p599 1": ["A-1"] }, refused: ["p7", "p300"] });
    const answer = await source.find(many);
    expect(answer.size).toBe(600);
    expect([...answer].filter(([, found]) => found === "refused").map(([key]) => key)).toEqual(
      ["p7", "p300"].map((name) => lookupKey(python(name))),
    );
    expect(answer.get(lookupKey(python("p599")))).toMatchObject([{ id: "A-1" }]);
    expect(answer.get(lookupKey(python("p8")))).toEqual([]);
    expect(requests.length).toBeLessThan(50);
  });

  test("counts as refused if only one of its spellings was", async () => {
    const haraka = { ecosystem: "npm", name: "Haraka", version: "1" };
    const { source } = await start({ packages: { "npm haraka 1": ["A-1"] }, refused: ["Haraka"] });
    expect((await source.find([haraka, torch])).get(lookupKey(haraka))).toBe("refused");
  });

  test.each(["p", "P"])("20 packages may be refused, but not 21 (names with %s)", async (letter) => {
    const names = Array.from({ length: 21 }, (_, i) => `${letter}${i}`);
    const npm = (name: string): Lookup => ({ ecosystem: "npm", name, version: "1" });
    const lookups = [...names.map(npm), npm("good")];
    const refused = (count: number) => names.slice(0, count).flatMap((name) => [name, name.toLowerCase()]);
    const answer = await (await start({ refused: refused(20) })).source.find(lookups);
    expect([...answer.values()].filter((found) => found === "refused")).toHaveLength(20);
    await expect((await start({ refused: refused(21) })).source.find(lookups)).rejects.toThrow("OSV answered with status 400.");
  });

  test("is a failure of the source if there are many, or nothing else", async () => {
    const few = await start({ refused: ["p1", "p2"] });
    await expect(few.source.find(many.slice(1, 3))).rejects.toThrow("OSV answered with status 400.");
    const most = await start({ refused: many.slice(0, 100).map(({ name }) => name) });
    await expect(most.source.find(many)).rejects.toThrow("OSV answered with status 400.");
    expect(most.requests.length).toBeLessThan(500);
  });
});
