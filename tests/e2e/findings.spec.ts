import { eq } from "drizzle-orm";
import { historyEntries } from "@/db/schema";
import { addFinding, answerFindings } from "@/services/findings";
import { listFindings } from "@/services/finding-queries";
import { createVersion, getVersion } from "@/services/registry";
import { advisory, ownerDb, seedCheck, seedComponents, seedFindings, seedVersion, userId } from "./database";
import { expect, expectAccessible, test } from "./helpers";

const asOwner = async () => ({ id: await userId("model_owner"), role: "model_owner" }) as const;
const statusesOf = async (versionId: string) => (await listFindings(ownerDb, versionId)).map(({ state }) => state.status);
const actionsOf = async (versionId: string) =>
  (await ownerDb.select().from(historyEntries).where(eq(historyEntries.versionId, versionId))).map(({ action }) => action);

async function answerAll(versionId: string, answer: "affected" | "not_affected"): Promise<void> {
  const findingIds = (await listFindings(ownerDb, versionId)).map(({ id }) => id);
  await answerFindings(ownerDb, await asOwner(), versionId, { findingIds, answer, reason: "Because" });
}

test("an owner answers several findings at once", async ({ openAs }) => {
  const versionId = await seedFindings([
    advisory("CVE-2026-1001", { isExploited: true, fixedIn: ["2.6.0"] }),
    advisory("CVE-2026-1002"),
    advisory("CVE-2026-1003", { severity: "low" }),
  ]);
  const page = await openAs("model_owner");
  await page.goto(`/versions/${versionId}`);
  await page.getByRole("link", { name: "Vulnerabilities", exact: true }).click();
  await expect(page.getByText("2 serious findings unanswered")).toBeVisible();
  const finding = page.getByRole("listitem").filter({ hasText: "CVE-2026-1001" });
  await expect(finding).toContainText("Exploited");
  await expect(finding).toContainText("Fixed in 2.6.0");
  await expect(finding.getByRole("link", { name: "EUVD" })).toHaveAttribute(
    "href",
    "https://euvd.enisa.europa.eu/vulnerability/CVE-2026-1001",
  );
  await expect(page.getByText("CVE-2026-1003", { exact: true })).toBeHidden();
  await page.getByText("Other findings (1)").click();
  await expect(page.getByText("CVE-2026-1003", { exact: true })).toBeVisible();

  await expect(page.getByRole("button", { name: "Answer selected" })).toBeDisabled();
  await page.getByRole("button", { name: "Select all unanswered serious findings (2)" }).click();
  await expect(page.getByText("2 selected")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Answer selected" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Save answer" }).click();
  await expect(dialog.getByText("Choose an answer.")).toBeVisible();
  await expect(dialog.getByText("Enter a reason.")).toBeVisible();
  await expectAccessible(page);
  await dialog.getByLabel("Not affected").check();
  await dialog.getByLabel("Reason").fill("We never load files from others");
  await dialog.getByRole("button", { name: "Save answer" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("2 answers wait for confirmation")).toBeVisible();
  await expect(finding).toContainText("We never load files from others");
  await expect(page.getByText("0 selected")).toBeVisible();
  expect((await statusesOf(versionId)).toSorted()).toEqual(["open", "waiting", "waiting"]);
  expect((await actionsOf(versionId)).filter((action) => action === "answer_findings")).toHaveLength(1);

  await page.goto(`/versions/${versionId}/history`);
  const entry = page.getByRole("listitem").filter({ hasText: "Findings answered" });
  await entry.getByText("2 findings").click();
  await expect(entry).toContainText("CVE-2026-1002 in torch 2.5.0: Not affected");
});

test("an approver confirms and refuses, and the owner sees why", async ({ openAs }) => {
  const versionId = await seedFindings([advisory("CVE-2026-2001"), advisory("CVE-2026-2002")]);
  await answerAll(versionId, "not_affected");
  const approver = await openAs("approver");
  await approver.goto(`/versions/${versionId}/findings`);
  await approver.getByLabel("Select CVE-2026-2001 in torch 2.5.0").check();
  await approver.getByRole("button", { name: "Confirm selected" }).click();
  await approver.getByRole("dialog").getByRole("button", { name: "Confirm" }).click();
  await expect(approver.getByRole("listitem").filter({ hasText: "CVE-2026-2001" })).toContainText("Confirmed by");
  await approver.getByRole("button", { name: "Select all waiting answers on this page (1)" }).click();
  await approver.getByRole("button", { name: "Refuse selected" }).click();
  await approver.getByLabel("Reason").fill("Please add a test");
  await approver.getByRole("dialog").getByRole("button", { name: "Refuse" }).click();
  await expect(approver.getByText("1 serious finding unanswered")).toBeVisible();

  const owner = await openAs("model_owner");
  await owner.goto(`/versions/${versionId}/findings`);
  const refused = owner.getByRole("listitem").filter({ hasText: "CVE-2026-2002" });
  await expect(refused).toContainText("Refused by");
  await expect(refused).toContainText("Please add a test");
  await expect(refused).toContainText("Unanswered");
  expect(await statusesOf(versionId)).toEqual(["not_affected", "open"]);
});

test("a viewer sees everything but cannot change anything", async ({ openAs }) => {
  const versionId = await seedFindings([advisory("CVE-2026-3001"), advisory("CVE-2026-3002", { severity: "low" })]);
  await seedCheck(versionId, [advisory("CVE-2026-3002", { severity: "low" })]);
  const page = await openAs("viewer");
  await page.goto(`/versions/${versionId}/findings`);
  await page.getByText("No longer reported (1)").click();
  await expect(page.getByText("CVE-2026-3001", { exact: true })).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Answer|Confirm|Refuse|Select|Add|Take/ })).toHaveCount(0);
});

test("texts from sources are only text", async ({ openAs }) => {
  const summary = '<img src=x onerror="alert(1)"> **bold** [link](https://evil.example)';
  const versionId = await seedFindings([advisory("GHSA-aaaa", { summary, url: "http://osv.example/1" })]);
  await addFinding(ownerDb, await asOwner(), versionId, { title: "<b>By hand</b>", description: summary, severity: "high", url: "" });
  const page = await openAs("viewer");
  await page.goto(`/versions/${versionId}/findings`);
  await expect(page.getByText(summary)).toHaveCount(2);
  await expect(page.getByText("<b>By hand</b>")).toBeVisible();
  await expect(page.getByRole("main").getByRole("img")).toHaveCount(0);
  await expect(page.locator('a[href*="osv.example"], a[href*="evil.example"], a[href*="euvd"]')).toHaveCount(0);
});

test("a problem of the model is added by hand, and offered to the next version", async ({ openAs }) => {
  const versionId = await seedFindings([advisory("CVE-2026-4001")]);
  await answerAll(versionId, "affected");
  const page = await openAs("model_owner");
  await page.goto(`/versions/${versionId}/findings`);
  await page.getByRole("button", { name: "Add a finding" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog.getByText("Enter a title.")).toBeVisible();
  await dialog.getByLabel("Title").fill("Repeats secrets");
  await dialog.getByLabel("Description").fill("If asked twice");
  await dialog.getByLabel("Severity").click();
  await page.getByRole("option", { name: "Critical" }).click();
  await dialog.getByLabel("Link").fill("https://avidml.org/1");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden();
  const added = page.getByRole("listitem").filter({ hasText: "Repeats secrets" });
  await expect(added).toContainText("Critical");
  await expect(added.getByRole("link", { name: "Source" })).toHaveAttribute("href", "https://avidml.org/1");

  const { model } = await getVersion(ownerDb, versionId);
  const next = await createVersion(ownerDb, await asOwner(), model.id, "2.0");
  await seedCheck(next, [advisory("CVE-2026-4001")]);
  await page.goto(`/versions/${next}/findings`);
  const offer = page.getByRole("region", { name: "From version 1.0" });
  await expect(offer).toContainText("CVE-2026-4001 in torch 2.5.0: Affected");
  await expectAccessible(page);
  await offer.getByRole("button", { name: "Take over selected" }).click();
  await expect(offer).toHaveCount(0);
  await expect(page.getByText("Taken over from version 1.0: Because")).toBeVisible();
  expect((await statusesOf(next)).toSorted()).toEqual(["affected", "open"]);
});

test("large lists are quick and have pages", async ({ openAs }) => {
  const versionId = await seedVersion();
  await seedComponents(versionId, 5_000);
  await seedCheck(versionId, Array.from({ length: 1_000 }, (_, i) => advisory(`CVE-2026-${10_000 + i}`)));
  const page = await openAs("model_owner");
  await page.goto(`/versions/${versionId}`);
  const times: number[] = [];
  // The fastest of three, because other tests that run at the same time can slow down a single one.
  for (let i = 0; i < 3; i += 1) {
    const start = performance.now();
    await page.goto(`/versions/${versionId}/findings`);
    await expect(page.getByText("CVE-2026-10099", { exact: true })).toBeVisible();
    times.push(performance.now() - start);
  }
  expect(Math.min(...times)).toBeLessThan(2_000);
  await expect(page.getByText("CVE-2026-10100", { exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "Next page" }).click();
  await expect(page.getByText("CVE-2026-10100", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Select all unanswered serious findings (500 of 1000)" }).click();
  await expect(page.getByText("500 selected")).toBeVisible();
});

test("findings can be answered with the keyboard", async ({ openAs }) => {
  const versionId = await seedFindings([advisory("CVE-2026-5001")]);
  const page = await openAs("model_owner");
  await page.goto(`/versions/${versionId}/findings`);
  await page.getByLabel("Select CVE-2026-5001 in torch 2.5.0").focus();
  await page.keyboard.press("Space");
  await page.getByRole("button", { name: "Answer selected" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("dialog").getByLabel("Affected", { exact: true }).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Update planned");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByText("1 known vulnerability")).toBeVisible();
});
