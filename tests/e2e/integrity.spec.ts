import { seedVersion } from "./database";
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
