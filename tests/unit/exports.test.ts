import { describeOpenFindings } from "@/evidence/components";
import { expect, test } from "vitest";
import { sha256 } from "@/domain/chain";
import { toJson } from "@/exports/json";
import { toMarkdown } from "@/exports/markdown";
import { toPdf } from "@/exports/pdf";
import { FULL_CARD } from "../full-card";
import { COMPONENT, answered, dataOf, sampleFinding, sampleVersion, vulnerabilityData } from "./export-samples";
import { withinLimit } from "../speed";

const TODAY = "2027-02-01";

test("text exports include the approval", () => {
  const data = dataOf(sampleVersion(), TODAY);
  for (const text of [toMarkdown(data), toJson(data)])
    for (const part of ["Mail sorter", "internal data only", "Anton Approver", "2027-12-31", "Acme", FULL_CARD.risks])
      expect(text).toContain(part);
  expect(toMarkdown(data)).toContain("Status: Approved");
  expect(JSON.parse(toJson(data)).status).toBe("approved");
});

test("JSON keeps card text unchanged", () => {
  const card = { ...FULL_CARD, purpose: 'Quotes " and \\ and\r\nlines, Ελλάδα 🚀 <b>' };
  expect(JSON.parse(toJson(dataOf(sampleVersion({ card }), TODAY))).card).toEqual(card);
});

test("expired version exports as expired", () => {
  const data = dataOf(sampleVersion(), "2028-01-01");
  expect(data.status).toBe("expired");
  expect(toMarkdown(data)).toContain("Status: Expired");
  expect(toMarkdown(data)).toContain("Do not use");
});

test("a draft has no approval details", () => {
  const draft = sampleVersion({
    status: "draft",
    approverId: null,
    approverName: null,
    approvedAt: null,
    expiresOn: null,
    conditions: null,
  });
  const data = dataOf(draft, TODAY);
  expect(toMarkdown(data)).not.toContain("Approved by");
  expect(JSON.parse(toJson(data))).toMatchObject({ status: "draft", approvedBy: null, conditions: null });
});

const pageCount = (pdf: Buffer) => pdf.toString("latin1").match(/\/Type \/Page\b(?!s)/g)?.length ?? 0;

test("PDF handles all scripts", async () => {
  const card = { ...FULL_CARD, purpose: "Größe Ελλάδα 模型 🚀\tTab\r\nLine" };
  const pdf = await toPdf(dataOf(sampleVersion({ card }), TODAY));
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  expect(pageCount(pdf)).toBe(1);
});

test("long card spans pages", async () => {
  const card = { ...FULL_CARD, evaluation: "Long text. ".repeat(2000).slice(0, 20_000) };
  expect(pageCount(await toPdf(dataOf(sampleVersion({ card }), TODAY)))).toBeGreaterThan(3);
});

/** In milliseconds. The clock would also count waiting for other programs. */
async function computingTime(run: () => Promise<unknown>): Promise<number> {
  const start = process.threadCpuUsage();
  await run();
  const { user, system } = process.threadCpuUsage(start);
  return (user + system) / 1_000;
}

test("text without spaces, such as a pasted picture, does not block the server", async () => {
  // Hashes instead of one repeated part, because pdfkit remembers what it has measured before.
  const pasted = Array.from({ length: 400 }, (_, i) => sha256(String(i))).join("");
  const card = { ...FULL_CARD, evaluation: pasted };
  expect(await computingTime(() => toPdf(dataOf(sampleVersion({ card }), TODAY)))).toBeLessThan(withinLimit(3_000));
}, 60_000);

test.each([
  ["no-break spaces", "Wort\u00a0", 15_000],
  ["narrow no-break spaces", "Wort\u202f", 15_000],
  ["wide spaces", "\u3000", 15_000],
  ["tabs", "\t", 100_000],
  ["spaces", " ", 100_000],
  ["very wide gaps", `a${"\t".repeat(10_000)}`, 100_000],
])("long text with only %s does not block the server", async (_name, part, length) => {
  const card = { ...FULL_CARD, evaluation: part.repeat(Math.ceil(length / part.length)).slice(0, length) };
  expect(await computingTime(() => toPdf(dataOf(sampleVersion({ card }), TODAY)))).toBeLessThan(withinLimit(500));
}, 60_000);

const NOW = new Date(`${TODAY}T12:00:00Z`);
const CLEAN = "No known vulnerabilities";
const about = (...input: Parameters<typeof vulnerabilityData>) => dataOf(sampleVersion(), TODAY, NOW, vulnerabilityData(...input));

test("only a clean version is called clean", () => {
  const finding = sampleFinding();
  for (const render of [toMarkdown, toJson]) {
    expect(render(about([COMPONENT], [], NOW))).toContain(CLEAN);
    for (const data of [
      about([], [], NOW),
      about([COMPONENT], [], NOW, { isSwitchedOn: false }),
      about([COMPONENT], [], NOW, { skipped: 1 }),
      about([COMPONENT], [finding], NOW),
      about([COMPONENT], [{ ...finding, ...answered("not_affected", "waiting") }], NOW),
    ])
      expect(render(data)).not.toContain(CLEAN);
  }
});

test("readable exports contain serious findings with their answers", () => {
  const decision = { kind: "confirm", reason: "Agreed", actorName: "Anton Approver", at: "2027-01-22T08:00:00.000Z" } as const;
  const minor = sampleFinding({ id: "minor", vulnerabilityId: "CVE-2026-2002", isSerious: false, severity: "low" });
  const gone = sampleFinding({ id: "gone", vulnerabilityId: "CVE-2026-3003", state: { status: "gone", needsAnswer: false, hasChanged: false, latestAnswerId: null } });
  const data = about([COMPONENT], [{ ...sampleFinding(answered("not_affected")), decision }, minor, gone], NOW);
  const markdown = toMarkdown(data);
  for (const part of ["- Components: 1", "CVE\\-2026\\-1001 in torch 2\\.5\\.0", "Not affected", "Only our own files are loaded", "Olga Owner", "Anton Approver", "1 less serious finding"])
    expect(markdown).toContain(part);
  expect(markdown).not.toMatch(/2002|3003/);
  const { components, vulnerabilities } = JSON.parse(toJson(data));
  expect(components).toBe(1);
  expect(vulnerabilities.notice).toEqual(["1 less serious finding unanswered"]);
  expect(vulnerabilities.serious).toMatchObject([{ id: "CVE-2026-1001", component: "torch 2.5.0", status: "not_affected", answer: { reason: "Only our own files are loaded" } }]);
  expect(vulnerabilities.serious).toHaveLength(1);
});

test("texts from sources stay text in Markdown", () => {
  const title = "<img src=x> **bold** [a](https://evil.example)\n# Heading";
  const markdown = toMarkdown(about([COMPONENT], [sampleFinding({ title })], NOW));
  expect(markdown).not.toContain("<img");
  expect(markdown).not.toContain("**bold**");
  expect(markdown).not.toContain("[a](");
  expect(markdown).not.toContain("\n# Heading");
});

test("a PDF with many findings is made quickly", async () => {
  const findings = Array.from({ length: 1_000 }, (_, i) => sampleFinding({ id: String(i), vulnerabilityId: `CVE-2026-${10_000 + i}` }));
  const start = performance.now();
  expect(pageCount(await toPdf(about([COMPONENT], findings, NOW)))).toBeGreaterThan(10);
  expect(performance.now() - start).toBeLessThan(withinLimit(3_000));
}, 60_000);

test("a package from before checks were recorded does not claim that there was none", () => {
  const noteFor = (approval: object) =>
    describeOpenFindings({ entries: [{ seq: 1, content: { action: "approve", snapshot: { approval } } }] } as never)[0].text;
  expect(noteFor({ openFindings: [] })).toContain("does not say whether");
  expect(noteFor({ openFindings: [], check: { checkedAt: null, components: 1, notChecked: 1 } })).toContain("had not been checked");
});
