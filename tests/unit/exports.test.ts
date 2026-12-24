import { expect, test } from "vitest";
import { sha256 } from "@/domain/chain";
import { exportData } from "@/exports/data";
import { toJson } from "@/exports/json";
import { toMarkdown } from "@/exports/markdown";
import { toPdf } from "@/exports/pdf";
import { FULL_CARD } from "../full-card";
import { sampleVersion } from "./export-samples";

const TODAY = "2027-02-01";

test("text exports include the approval", () => {
  const data = exportData(sampleVersion(), TODAY);
  for (const text of [toMarkdown(data), toJson(data)])
    for (const part of ["Mail sorter", "internal data only", "Anton Approver", "2027-12-31", "Acme", FULL_CARD.risks])
      expect(text).toContain(part);
  expect(toMarkdown(data)).toContain("Status: Approved");
  expect(JSON.parse(toJson(data)).status).toBe("approved");
});

test("JSON keeps card text unchanged", () => {
  const card = { ...FULL_CARD, purpose: 'Quotes " and \\ and\r\nlines, Ελλάδα 🚀 <b>' };
  expect(JSON.parse(toJson(exportData(sampleVersion({ card }), TODAY))).card).toEqual(card);
});

test("expired version exports as expired", () => {
  const data = exportData(sampleVersion(), "2028-01-01");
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
  const data = exportData(draft, TODAY);
  expect(toMarkdown(data)).not.toContain("Approved by");
  expect(JSON.parse(toJson(data))).toMatchObject({ status: "draft", approvedBy: null, conditions: null });
});

const pageCount = (pdf: Buffer) => pdf.toString("latin1").match(/\/Type \/Page\b(?!s)/g)?.length ?? 0;

test("PDF handles all scripts", async () => {
  const card = { ...FULL_CARD, purpose: "Größe Ελλάδα 模型 🚀\tTab\r\nLine" };
  const pdf = await toPdf(exportData(sampleVersion({ card }), TODAY));
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  expect(pageCount(pdf)).toBe(1);
});

test("long card spans pages", async () => {
  const card = { ...FULL_CARD, evaluation: "Long text. ".repeat(2000).slice(0, 20_000) };
  expect(pageCount(await toPdf(exportData(sampleVersion({ card }), TODAY)))).toBeGreaterThan(3);
});

test("text without spaces, such as a pasted picture, does not block the server", async () => {
  // Hashes instead of one repeated part, because pdfkit remembers what it has measured before.
  const pasted = Array.from({ length: 400 }, (_, i) => sha256(String(i))).join("");
  const card = { ...FULL_CARD, evaluation: pasted };
  const start = performance.now();
  await toPdf(exportData(sampleVersion({ card }), TODAY));
  expect(performance.now() - start).toBeLessThan(3_000);
}, 60_000);
