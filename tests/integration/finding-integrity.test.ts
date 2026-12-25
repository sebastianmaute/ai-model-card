import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { findings, type CheckSnapshot } from "@/db/schema";
import { addFinding, answerFindings } from "@/services/findings";
import { record } from "@/services/history";
import { verifyHistory } from "@/services/integrity";
import { getVersion } from "@/services/registry";
import { checksOf, findingsOf, makeListed, python, rated, startOsv, statusesOf } from "./finding-helpers";
import { db } from "./helpers";

const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
const problems = async () => (await verifyHistory(db)).problems;
/** Only needs the rights of the app's own database account. */
const tamper = (statement: string) => db.execute(sql.raw(statement));

/** A version in which only the first finding has an answer. */
async function withAnswer(first: string, ...others: string[]) {
  const { owner, versionId } = await makeListed(python("torch"));
  const osv = await startOsv({ torch: [first, ...others] });
  await osv.check();
  const [{ id }] = (await findingsOf(versionId)).filter(({ vulnerabilityId }) => vulnerabilityId === first);
  const answer = (findingId: string, value: "affected" | "not_affected") =>
    answerFindings(db, owner, versionId, { findingIds: [findingId], answer: value, reason: "Test" });
  await answer(id, "affected");
  expect(await problems()).toEqual([]);
  return { versionId, osv, id, answer };
}

test("an answer that was moved to another vulnerability is found, and stays found after a check", async () => {
  const { versionId, osv, id } = await withAnswer("CVE-1", "CVE-9");
  await tamper(`UPDATE findings SET merged_into = '${id}' WHERE vulnerability_id = 'CVE-9'`);
  await tamper(`UPDATE findings SET vulnerability_id = 'CVE-9' WHERE id = '${id}'`);
  const expected = [`Version ${versionId} does not match its history: what findings are about, joined findings.`];
  expect(await problems()).toEqual(expected);
  await osv.check(later(1));
  expect(await problems()).toEqual(expected);
});

test("a check does not make a wrong name right by giving the finding a new one", async () => {
  const { versionId, osv, id } = await withAnswer("CVE-1");
  await tamper(`UPDATE findings SET vulnerability_id = 'GHSA-9' WHERE id = '${id}'`);
  osv.report({ torch: ["CVE-1", "GHSA-9"] });
  osv.data.advisories = { "GHSA-9": { aliases: ["CVE-9"] } };
  await osv.check(later(1));
  expect((await findingsOf(versionId)).map(({ vulnerabilityId }) => vulnerabilityId)).toEqual(["CVE-1", "CVE-9"]);
  expect(await problems()).toEqual([`Version ${versionId} does not match its history: what findings are about.`]);
});

test.each([
  ["name", "component_name = 'numpy'"],
  ["version", "component_version = '2.0'"],
])("an answer that was moved to a component with another %s is found", async (_what, change) => {
  const { versionId } = await withAnswer("CVE-1");
  await tamper(`UPDATE findings SET ${change}`);
  expect(await problems()).toEqual([`Version ${versionId} does not match its history: what findings are about.`]);
});

test("an answer that was moved to another component by its key is found, and stays found after a check", async () => {
  const { owner, versionId } = await makeListed(python("torch"), python("numpy"));
  const osv = await startOsv({ torch: ["CVE-1"], numpy: ["CVE-1"] });
  await osv.check();
  const [numpy, torch] = await findingsOf(versionId);
  await answerFindings(db, owner, versionId, { findingIds: [torch.id], answer: "affected", reason: "Test" });
  await tamper(`UPDATE findings SET component_key = 'other' WHERE id = '${numpy.id}'`);
  await tamper(`UPDATE findings SET component_key = '${numpy.componentKey}' WHERE id = '${torch.id}'`);
  await tamper(`UPDATE findings SET component_key = '${torch.componentKey}' WHERE id = '${numpy.id}'`);
  const expected = [`Version ${versionId} does not match its history: what findings are about.`];
  expect(await problems()).toEqual(expected);
  await osv.check(later(1));
  expect(await problems()).toEqual(expected);
});

test("a later joining does not bring back answers that no longer count", async () => {
  const { versionId, osv, id, answer } = await withAnswer("GHSA-1", "PYSEC-1");
  const [other] = (await findingsOf(versionId)).filter((finding) => finding.id !== id);
  await answer(other.id, "not_affected");
  osv.data.advisories = { "GHSA-1": { aliases: ["CVE-1"] }, "PYSEC-1": { aliases: ["CVE-1"] } };
  await osv.check(later(1));
  expect(await statusesOf(versionId)).toEqual(["CVE-1 open"]);
  osv.report({ torch: ["GHSA-1", "PYSEC-1", "GHSA-0"] });
  await osv.check(later(2));
  expect(await problems()).toEqual([]);
  await tamper("UPDATE findings SET answers_count_from = NULL WHERE merged_into IS NULL");
  osv.data.advisories = { ...osv.data.advisories, "GHSA-0": { aliases: ["CVE-1"] } };
  await osv.check(later(3));
  expect((await problems()).join()).toContain("joined findings");
});

test("a serious finding is protected before anyone answers it", async () => {
  const { versionId } = await withAnswer("CVE-1", "CVE-9");
  await tamper("UPDATE findings SET vulnerability_id = 'CVE-8' WHERE vulnerability_id = 'CVE-9'");
  expect(await problems()).toEqual([`Version ${versionId} does not match its history: what findings are about.`]);
});

test("findings that a check renames and joins are not reported", async () => {
  const { versionId, osv, id, answer } = await withAnswer("GHSA-1");
  osv.data.advisories = { "GHSA-1": { aliases: ["CVE-1"] } };
  await osv.check(later(1));
  expect(await statusesOf(versionId)).toEqual(["CVE-1 affected"]);
  expect(await problems()).toEqual([]);
  expect((await checksOf(versionId)).at(-1)?.snapshot).toEqual({
    serious: [],
    renamed: [{ findingId: id, from: "GHSA-1 in torch 1.0", to: "CVE-1 in torch 1.0" }],
  });

  osv.report({ torch: ["GHSA-1", "PYSEC-1"] });
  await osv.check(later(2));
  const [other] = (await findingsOf(versionId)).filter((finding) => finding.id !== id);
  await answer(other.id, "not_affected");
  osv.data.advisories = { ...osv.data.advisories, "PYSEC-1": { aliases: ["CVE-1"] } };
  await osv.check(later(3));
  expect(await statusesOf(versionId)).toEqual(["CVE-1 open"]);
  expect(await problems()).toEqual([]);
  // The next check finds nothing new, so it adds nothing to the history.
  const before = (await checksOf(versionId)).length;
  await osv.check(later(4));
  expect(await checksOf(versionId)).toHaveLength(before);

  // Different answers no longer count, and nobody can bring them back.
  await tamper("UPDATE findings SET answers_count_from = NULL, status = 'waiting' WHERE merged_into IS NULL");
  expect((await problems()).join()).toContain("joined findings");
});

test("a joined finding that is later joined again is not reported", async () => {
  const { versionId, osv } = await withAnswer("PYSEC-1");
  osv.report({ torch: ["PYSEC-1", "GHSA-1", "GHSA-0"] });
  await osv.check(later(1));
  osv.data.advisories = { "GHSA-1": { aliases: ["CVE-1"] }, "GHSA-0": { aliases: ["CVE-1"] } };
  await osv.check(later(2));
  osv.data.advisories = { ...osv.data.advisories, "PYSEC-1": { aliases: ["CVE-1"] } };
  await osv.check(later(3));
  expect(await statusesOf(versionId)).toEqual(["CVE-1 affected"]);
  expect(await problems()).toEqual([]);
});

test.each(["numpy", "torch"])("findings that were joined across components are found, even if everything else is put back: %s first", async (first) => {
  const { owner, versionId } = await makeListed(python("torch"), python("numpy"));
  const osv = await startOsv({ torch: ["CVE-1"], numpy: ["CVE-9"] });
  await osv.check();
  const all = await findingsOf(versionId);
  const [torch, numpy] = ["torch", "numpy"].map((name) => all.find(({ componentName }) => componentName === name)!);
  await answerFindings(db, owner, versionId, { findingIds: [torch.id], answer: "affected", reason: "Test" });
  await tamper(`UPDATE findings SET first_seen_at = first_seen_at - interval '1 day' WHERE component_name = '${first}'`);
  await tamper(`UPDATE findings SET component_key = '${numpy.componentKey}', aliases = '{CVE-9}' WHERE id = '${torch.id}'`);
  // Otherwise the check adds a new finding for torch, which is in the way of putting the old one back.
  osv.report({ numpy: ["CVE-9"] });
  await osv.check(later(1));
  await tamper(`UPDATE findings SET component_key = '${torch.componentKey}', component_name = 'torch', vulnerability_id = 'CVE-1', aliases = '{}'
    WHERE id = '${torch.id}'`);
  expect((await problems()).join()).toContain("joined findings");
  await osv.check(later(2));
  expect((await problems()).join()).toContain("joined findings");
});

test("a finding from before component keys were recorded is not reported", async () => {
  const { versionId: source } = await makeListed(python("torch"));
  const osv = await startOsv({ torch: ["CVE-1"] });
  await osv.check();
  const [row] = await findingsOf(source);
  const { versionId } = await makeListed(python("torch"));
  const { model } = await getVersion(db, versionId);
  const id = randomUUID();
  await db.insert(findings).values({ ...row, id, versionId });
  const { severity, isExploited } = row;
  const old = { serious: [{ findingId: id, vulnerabilityId: "CVE-1", component: "torch 1.0", severity, isExploited }] };
  await db.transaction((tx) =>
    record(tx, { action: "check_vulnerabilities", modelId: model.id, versionId, snapshot: old as unknown as CheckSnapshot }),
  );
  expect(await problems()).toEqual([]);
  await osv.check(later(1));
  expect(await problems()).toEqual([]);
});

test.each([
  ["component", "component_name = 'numpy'", "component_name = 'torch'"],
  ["key", "component_key = 'other'", "component_key = $KEY"],
  ["vulnerability", "vulnerability_id = 'CVE-7'", "vulnerability_id = 'CVE-1'"],
])("an answer given while a finding had another %s is found, even if it is put back", async (_what, move, back) => {
  const { owner, versionId } = await makeListed(python("torch"));
  const osv = await startOsv({ torch: ["CVE-1"] });
  await osv.check();
  const [finding] = await findingsOf(versionId);
  // An answer needs a component that is in the list, so the list gets the wrong key for a moment too.
  const setKey = (key: string) => tamper(`UPDATE version_components SET key = '${key}'`);
  await tamper(`UPDATE findings SET ${move}`);
  if (move.includes("component_key")) await setKey("other");
  await answerFindings(db, owner, versionId, { findingIds: [finding.id], answer: "not_affected", reason: "Test" });
  if (move.includes("component_key")) await setKey(finding.componentKey!);
  await tamper(`UPDATE findings SET ${back.replace("$KEY", `'${finding.componentKey}'`)}`);
  const expected = [`Version ${versionId} does not match its history: what findings are about.`];
  expect(await problems()).toEqual(expected);
  await osv.check(later(1));
  expect(await problems()).toEqual(expected);
});

test("an answer given while a finding added by hand had another title is found", async () => {
  const { owner, versionId } = await makeListed(python("torch"));
  await addFinding(db, owner, versionId, { title: "Leaks prompts", description: "", severity: "high", url: "" });
  const [{ id }] = await findingsOf(versionId);
  await tamper("UPDATE findings SET title = 'Harmless'");
  await answerFindings(db, owner, versionId, { findingIds: [id], answer: "not_affected", reason: "Test" });
  await tamper("UPDATE findings SET title = 'Leaks prompts'");
  expect(await problems()).toEqual([`Version ${versionId} does not match its history: what findings are about.`]);
});

test("an answer to a joined finding that was separated for a moment is found", async () => {
  const { owner, versionId } = await makeListed(python("torch"));
  const osv = await startOsv({ torch: ["CVE-1", "GHSA-1"] }, { advisories: rated("medium", "GHSA-1") });
  await osv.check();
  const [serious, minor] = await findingsOf(versionId);
  // The oldest one stays.
  await tamper(`UPDATE findings SET first_seen_at = first_seen_at - interval '1 day' WHERE id = '${serious.id}'`);
  osv.data.advisories = { "GHSA-1": { aliases: ["CVE-1"] } };
  await osv.check(later(1));
  expect((await findingsOf(versionId)).map(({ id }) => id)).toEqual([serious.id]);
  expect(await problems()).toEqual([]);
  // The history never named the less serious one. Only its joining shows that nobody can answer it any more.
  await tamper(`UPDATE findings SET merged_into = NULL, vulnerability_id = 'CVE-HARMLESS' WHERE id = '${minor.id}'`);
  await answerFindings(db, owner, versionId, { findingIds: [minor.id], answer: "affected", reason: "Test" });
  await tamper(`UPDATE findings SET merged_into = '${serious.id}' WHERE id = '${minor.id}'`);
  await tamper(`UPDATE findings SET status = 'affected', has_changed = true WHERE id = '${serious.id}'`);
  const expected = [`Version ${versionId} does not match its history: what findings are about.`];
  expect(await problems()).toEqual(expected);
  await osv.check(later(2));
  expect(await problems()).toEqual(expected);
});
