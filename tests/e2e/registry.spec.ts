import { seedVersion, uniqueName } from "./database";
import { expect, expectAccessible, test } from "./helpers";

test("home lists only approved", async ({ openAs }) => {
  const group = uniqueName("Group");
  for (const status of ["approved", "draft", "expired"] as const)
    await seedVersion({ name: `${group} ${status}`, status });
  const page = await openAs("viewer");
  await page.goto("/");
  await page.getByLabel("Search").fill(group);
  await page.getByRole("button", { name: "Apply" }).click();
  const table = page.getByRole("table", { name: "Models" });
  await expect(table.getByRole("row").filter({ hasText: group })).toHaveCount(1);
  await expect(table).toContainText(`${group} approved`);
});

test("conditions are visible in the list", async ({ openAs }) => {
  const name = uniqueName("Conditional");
  await seedVersion({ name, status: "approved", conditions: "internal data only" });
  const page = await openAs("viewer");
  await page.goto(`/?text=${encodeURIComponent(name)}`);
  await expect(page.getByRole("row").filter({ hasText: name })).toContainText("internal data only");
});

test("filters survive reload", async ({ openAs }) => {
  const name = uniqueName("Filtered");
  await seedVersion({ name, status: "retired", risk: "high" });
  const page = await openAs("viewer");
  await page.goto("/");
  await page.getByLabel("Search").fill(name);
  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "Retired" }).click();
  await page.getByRole("combobox", { name: "Risk" }).click();
  await page.getByRole("option", { name: "High" }).click();
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/status=retired/);
  await page.reload();
  await expect(page.getByLabel("Search")).toHaveValue(name);
  await expect(page.getByRole("combobox", { name: "Status" })).toHaveText("Retired");
  await expect(page.getByRole("combobox", { name: "Risk" })).toHaveText("High");
  await expect(page.getByRole("row").filter({ hasText: name })).toBeVisible();

  await page.getByRole("link", { name: "Reset" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByLabel("Search")).toHaveValue("");
  await expect(page.getByRole("combobox", { name: "Status" })).toHaveText("Approved");
});

test("empty result", async ({ openAs }) => {
  const page = await openAs("viewer");
  await page.goto(`/?text=${encodeURIComponent(uniqueName("Nothing"))}`);
  await expect(page.getByText("No models match these filters.")).toBeVisible();
});

test("long lists have pages", async ({ openAs }) => {
  const group = uniqueName("Many");
  await Promise.all(Array.from({ length: 51 }, (_, i) => seedVersion({ name: `${group} #${i}`, status: "approved" })));
  const page = await openAs("viewer");
  await page.goto(`/?text=${encodeURIComponent(group)}`);
  await expect(page.getByText("51 versions, page 1 of 2")).toBeVisible();
  await page.getByRole("link", { name: "Next page" }).click();
  await expect(page.getByText("51 versions, page 2 of 2")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: group })).toHaveCount(1);
});

test("queue marks own work", async ({ openAs }) => {
  const name = uniqueName("Queued");
  await seedVersion({ name, status: "in_review" });
  // Admins see the queue, but can never decide.
  const [admin, approver] = [await openAs("admin"), await openAs("approver")];
  for (const page of [admin, approver]) {
    await page.goto("/");
    await page.getByRole("link", { name: "Review queue" }).click();
    await expect(page.getByRole("row").filter({ hasText: name })).toBeVisible();
  }
  const text = "You cannot review this version";
  await expect(admin.getByRole("row").filter({ hasText: name })).toContainText(text);
  await expect(approver.getByRole("row").filter({ hasText: name })).not.toContainText(text);
});

test.describe("missing rights", () => {
  test.use({ allowedErrors: [/404/] });

  test("viewer has no review queue", async ({ openAs }) => {
    const page = await openAs("viewer");
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Registry" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Review queue" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "New model" })).toHaveCount(0);
    await page.goto("/review");
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  });
});

test("registry and review queue are accessible", async ({ openAs }) => {
  const group = uniqueName("Accessible");
  for (const status of ["draft", "in_review", "approved", "rejected", "retired", "expired"] as const)
    await seedVersion({ name: `${group} ${status}`, status, conditions: "internal data only" });
  const page = await openAs("admin");
  await page.goto(`/?status=all&text=${encodeURIComponent(group)}`);
  await expect(page.getByRole("row").filter({ hasText: group })).toHaveCount(6);
  await expectAccessible(page);
  await page.goto("/review");
  await expect(page.getByRole("row").filter({ hasText: group })).toHaveCount(1);
  await expectAccessible(page);
});

test("a page after the last one leads to the last one", async ({ openAs }) => {
  const name = uniqueName("Last");
  await seedVersion({ name, status: "approved" });
  const page = await openAs("viewer");
  await page.goto(`/?text=${encodeURIComponent(name)}&page=7`);
  await expect(page.getByRole("row").filter({ hasText: name })).toHaveCount(1);
  await expect(page.getByText("1 version, page 1 of 1")).toBeVisible();
  await expect(page).not.toHaveURL(/page=/);
});

test("very long words do not stretch the tables", async ({ openAs }) => {
  const word = `${uniqueName("Long").replaceAll(" ", "")}${"W".repeat(150)}`;
  const versionId = await seedVersion({
    name: word,
    label: "V".repeat(50),
    status: "approved",
    origin: "third_party",
    provider: "P".repeat(200),
    conditions: "C".repeat(300),
  });
  const page = await openAs("viewer");
  const widths = (table: string) =>
    page.getByRole("table", { name: table }).getByRole("cell").evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().width));
  await page.goto(`/?text=${word}`);
  expect(Math.max(...(await widths("Models")))).toBeLessThan(400);
  await page.goto(`/versions/${versionId}`);
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await overflow()).toBe(0);
  await page.getByRole("heading", { level: 1 }).getByRole("link").click();
  await expect(page.getByRole("table", { name: "Versions" })).toBeVisible();
  expect(Math.max(...(await widths("Versions")))).toBeLessThan(700);
  expect(await overflow()).toBe(0);
});
