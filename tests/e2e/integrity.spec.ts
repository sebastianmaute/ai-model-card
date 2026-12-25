import { readFileSync } from "node:fs";
import { checkEvidence } from "@/evidence/check";
import { createModel } from "@/services/registry";
import { ownerDb, seedVersion, uniqueName, userId } from "./database";
import { expect, expectAccessible, test } from "./helpers";

test("integrity page shows problems to approvers", async ({ openAs }) => {
  // Test data is written past the app, so it has no history, which the check has to notice.
  await seedVersion();
  const page = await openAs("approver");
  await page.goto("/");
  await page.getByRole("link", { name: "Integrity" }).click();
  await expect(page.getByRole("heading", { name: "Integrity" })).toBeVisible();
  await expect(page.getByText("The history has problems")).toBeVisible();
  await expect(page.getByText(/^\d+ entries checked/)).toBeVisible();
  await expect(page.getByRole("list", { name: "Problems" })).toContainText("has no history");
  await expect(page.getByText("There are no outside proofs yet")).toBeVisible();
  await expectAccessible(page);
});

test.describe("without the right role", () => {
  test.use({ allowedErrors: [/404/] });

  test("integrity page is hidden from viewers", async ({ openAs }) => {
    const page = await openAs("viewer");
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Integrity" })).toHaveCount(0);
    await page.goto("/integrity");
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  });
});

test("evidence package can be downloaded and checked", async ({ openAs }) => {
  const ownerId = await userId("model_owner");
  const { versionId } = await createModel(
    ownerDb,
    { id: ownerId, role: "model_owner" },
    { name: uniqueName("Proven"), origin: "in_house", provider: null, ownerId, label: "1.0", risk: "low" },
  );
  const page = await openAs("viewer");
  await page.goto(`/versions/${versionId}`);
  await expectAccessible(page);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Evidence package" }).click();
  const file = JSON.parse(readFileSync(await (await download).path(), "utf8"));
  const findings = await checkEvidence(file, {});
  expect(findings.filter(({ result }) => result === "failed")).toEqual([]);
  await page.goto(`/versions/${versionId}/history`);
  await expect(page.getByText("Evidence package downloaded")).toBeVisible();
});
