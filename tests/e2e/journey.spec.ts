import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { FULL_CARD } from "../full-card";
import { SECTIONS } from "@/domain/card";
import { PASSWORD, uniqueName } from "./database";
import { expect, signIn, test } from "./helpers";

type Person = Readonly<{ name: string; email: string }>;

async function addUser(page: Page, role: "Model owner" | "Approver" | "Viewer"): Promise<Person> {
  const name = uniqueName(role);
  const email = `${name.replaceAll(" ", ".").toLowerCase()}@example.test`;
  await page.getByRole("button", { name: "Add user" }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByLabel("Role").click();
  await page.getByRole("option", { name: role }).click();
  await page.getByRole("button", { name: "Create user" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  return { name, email };
}

test("a model goes from a new account to approved use", async ({ openAs }) => {
  test.slow();
  const admin = await openAs("admin");
  await admin.goto("/users");
  const [owner, approver, viewer] = [
    await addUser(admin, "Model owner"),
    await addUser(admin, "Approver"),
    await addUser(admin, "Viewer"),
  ];

  const ownerPage = await openAs(null);
  await signIn(ownerPage, owner.email, PASSWORD);
  const model = uniqueName("Journey");
  await ownerPage.getByRole("link", { name: "New model" }).click();
  await ownerPage.getByLabel("Name").fill(model);
  await ownerPage.getByLabel("Version").fill("1.0");
  await ownerPage.getByRole("button", { name: "Create model" }).click();
  await ownerPage.getByRole("link", { name: "Edit card" }).click();
  for (const { key, title } of SECTIONS) await ownerPage.getByRole("textbox", { name: title }).fill(FULL_CARD[key]);
  await ownerPage.getByRole("button", { name: "Save card" }).click();
  await ownerPage.getByRole("button", { name: "Submit for review" }).click();
  await expect(ownerPage.getByTestId("status")).toHaveText("In review");

  const approverPage = await openAs(null);
  await signIn(approverPage, approver.email, PASSWORD);
  await approverPage.getByRole("link", { name: "Review queue" }).click();
  await approverPage.getByRole("link", { name: model }).click();
  await approverPage.getByRole("button", { name: "Approve" }).click();
  await approverPage.getByLabel("Valid until").fill("2999-12-31");
  await approverPage.getByLabel("Conditions").fill("internal data only");
  await approverPage.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
  await expect(approverPage.getByTestId("status")).toHaveText("Approved");

  const viewerPage = await openAs(null);
  await signIn(viewerPage, viewer.email, PASSWORD);
  await viewerPage.getByLabel("Search").fill(model);
  await viewerPage.getByRole("button", { name: "Apply" }).click();
  await expect(viewerPage.getByRole("row").filter({ hasText: model })).toContainText("internal data only");
  await viewerPage.getByRole("link", { name: model }).click();
  const download = viewerPage.waitForEvent("download");
  await viewerPage.getByRole("link", { name: "JSON", exact: true }).click();
  const exported = JSON.parse(readFileSync(await (await download).path(), "utf8"));
  expect(exported).toMatchObject({
    model,
    status: "approved",
    conditions: "internal data only",
    approvedBy: approver.name,
    card: FULL_CARD,
  });

  await viewerPage.getByRole("link", { name: "History" }).click();
  // Newest first.
  await expect(viewerPage.getByRole("listitem")).toContainText([
    `Approved by ${approver.name}`,
    `Submitted for review by ${owner.name}`,
    `Edited by ${owner.name}`,
    `Created by ${owner.name}`,
  ]);
});
