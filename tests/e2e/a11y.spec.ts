import { expect, expectAccessible, test } from "./helpers";

test("login page is accessible", async ({ openAs }) => {
  const page = await openAs(null);
  await page.goto("/login");
  await expectAccessible(page);
});

test("account, users and settings pages are accessible", async ({ openAs }) => {
  const page = await openAs("admin");
  await page.goto("/account");
  await expect(page.getByRole("heading", { name: "Account" })).toBeVisible();
  await expectAccessible(page);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  await expectAccessible(page);
  await page.goto("/users");
  await expect(page.getByRole("heading", { name: "Users" })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Add user" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expectAccessible(page);
});
