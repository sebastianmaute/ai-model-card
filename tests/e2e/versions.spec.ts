import { FULL_CARD } from "../full-card";
import { record } from "@/services/history";
import { getVersion, saveCard } from "@/services/registry";
import { submit, withdraw } from "@/services/workflow";
import { ownerDb, seedVersion, uniqueName, userId } from "./database";
import { expect, expectAccessible, test } from "./helpers";

test("create a model and a second version", async ({ openAs }) => {
  const page = await openAs("model_owner");
  const name = uniqueName("Sorter");
  await page.goto("/models/new");
  await page.getByLabel("Model name").fill(name);
  await page.getByRole("combobox", { name: "Origin" }).click();
  await page.getByRole("option", { name: "Third-party" }).click();
  await page.getByRole("button", { name: "Create model" }).click();
  await expect(page.getByText("Enter the provider of this third-party model.")).toBeVisible();
  await expect(page.getByLabel("Model name")).toHaveValue(name);
  await page.getByLabel("Provider").fill("Acme");
  await page.getByRole("button", { name: "Create model" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(name);
  await expect(page.getByTestId("status")).toHaveText("Draft");

  await page.getByRole("link", { name: "Edit card" }).click();
  await page.getByRole("textbox", { name: "Purpose" }).fill("Sorts mail by topic.");
  await page.getByRole("button", { name: "Save card" }).click();
  await expect(page.getByText("Sorts mail by topic.")).toBeVisible();

  await page.getByRole("link", { name }).click();
  await page.getByRole("button", { name: "New version" }).click();
  await page.getByLabel("Version", { exact: true }).fill("2.0");
  await page.getByRole("button", { name: "Create version" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("2.0");
  await expect(page.getByTestId("status")).toHaveText("Draft");
  await expect(page.getByText("Sorts mail by topic.")).toBeVisible();
});

test("an admin creates a model for a model owner", async ({ openAs }) => {
  const page = await openAs("admin");
  await page.goto("/models/new");
  await page.getByLabel("Model name").fill(uniqueName("Assigned"));
  await page.getByRole("combobox", { name: "Owner" }).click();
  await page.getByRole("option", { name: "Test model_owner" }).click();
  await page.getByRole("button", { name: "Create model" }).click();
  await expect(page.getByTestId("facts")).toContainText("Test model_owner");
});

test.describe("missing rights", () => {
  test.use({ allowedErrors: [/404/] });

  test("viewers cannot create or edit", async ({ openAs }) => {
    const page = await openAs("viewer");
    const versionId = await seedVersion();
    for (const path of ["/models/new", `/versions/${versionId}/edit`, "/versions/abc", "/models/abc"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    }
  });
});

test("model page lists versions", async ({ openAs }) => {
  const page = await openAs("viewer");
  const versionId = await seedVersion({ status: "expired", conditions: "internal data only" });
  const { model } = await getVersion(ownerDb, versionId);
  await page.goto(`/models/${model.id}`);
  const row = page.getByRole("table", { name: "Versions" }).getByRole("row").filter({ hasText: "1.0" });
  await expect(row).toContainText("Expired");
  await expect(row).toContainText("internal data only");
  await expect(page.getByRole("button", { name: "New version" })).toHaveCount(0);
  await expectAccessible(page);
});

test("outdated approval is refused", async ({ openAs }) => {
  const page = await openAs("approver");
  const versionId = await seedVersion({ status: "in_review" });
  await page.goto(`/versions/${versionId}`);

  const owner = { id: await userId("model_owner"), role: "model_owner" } as const;
  await withdraw(ownerDb, owner, versionId);
  const card = { ...FULL_CARD, purpose: "Now decides about people." };
  await saveCard(ownerDb, owner, versionId, { card, risk: "high", expectedRevision: 1 });
  await submit(ownerDb, owner, versionId, { expectedRevision: 2 });

  await page.getByRole("button", { name: "Approve" }).click();
  await page.getByLabel("Valid until").fill("2999-12-31");
  await page.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("copy it first. Then reload the page");
  expect((await getVersion(ownerDb, versionId)).status).toBe("in_review");
});

test("approver approves with conditions", async ({ openAs }) => {
  const page = await openAs("approver");
  const versionId = await seedVersion({ status: "in_review" });
  await page.goto(`/versions/${versionId}`);
  await page.getByRole("button", { name: "Approve" }).click();
  await page.getByLabel("Conditions").fill("internal data only");
  await page.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Enter a valid date.")).toBeVisible();
  await page.getByLabel("Valid until").fill("2999-12-31");
  await page.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
  await expect(page.getByTestId("status")).toHaveText("Approved");
  await expect(page.getByTestId("facts")).toContainText("Test approver");
});

test("approved card shows status, conditions and expiry", async ({ openAs }) => {
  const page = await openAs("viewer");
  const versionId = await seedVersion({
    status: "approved",
    conditions: "internal data only",
    expiresOn: "2999-06-30",
  });
  await page.goto(`/versions/${versionId}`);
  await expect(page.getByTestId("status")).toHaveText("Approved");
  await expect(page.getByText("internal data only")).toBeVisible();
  await expect(page.getByText("30 Jun 2999")).toBeVisible();
  await expect(page.getByText("Do not use")).toHaveCount(0);
});

test("expired card warns", async ({ openAs }) => {
  const page = await openAs("viewer");
  await page.goto(`/versions/${await seedVersion({ status: "expired" })}`);
  await expect(page.getByText("Do not use: approval has expired")).toBeVisible();
  await expect(page.getByTestId("status")).toHaveText("Expired");
});

test("buttons match permissions", async ({ openAs }) => {
  const versionId = await seedVersion({ status: "in_review" });
  const [owner, approver, viewer] = [await openAs("model_owner"), await openAs("approver"), await openAs("viewer")];
  for (const page of [owner, approver, viewer]) {
    await page.goto(`/versions/${versionId}`);
    await expect(page.getByTestId("status")).toHaveText("In review");
  }
  const withdrawButton = { name: "Withdraw" };
  const approveButton = { name: "Approve" };
  await expect(owner.getByRole("button", withdrawButton)).toBeVisible();
  await expect(owner.getByRole("button", approveButton)).toHaveCount(0);
  await expect(approver.getByRole("button", approveButton)).toBeVisible();
  await expect(approver.getByRole("button", withdrawButton)).toHaveCount(0);
  // Everyone may download evidence, but a viewer can do nothing else.
  await expect(viewer.getByRole("main").getByRole("button")).toHaveText(["Evidence package"]);
});

test("incomplete submit lists sections", async ({ openAs }) => {
  const page = await openAs("model_owner");
  const versionId = await seedVersion({ purpose: " " });
  await page.goto(`/versions/${versionId}`);
  await page.getByRole("button", { name: "Submit for review" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Fill in these sections first: Purpose.");
});

test("stale save keeps typed text", async ({ openAs }) => {
  const versionId = await seedVersion();
  const [first, second] = [await openAs("model_owner"), await openAs("admin")];
  for (const page of [first, second]) await page.goto(`/versions/${versionId}/edit`);
  await first.getByRole("textbox", { name: "Purpose" }).fill("First text");
  await first.getByRole("button", { name: "Save card" }).click();
  await expect(first.getByText("First text")).toBeVisible();
  await second.getByRole("textbox", { name: "Purpose" }).fill("Second text");
  await second.getByRole("button", { name: "Save card" }).click();
  await expect(second.getByRole("main").getByRole("alert")).toContainText("changed since you opened it");
  await expect(second.getByRole("textbox", { name: "Purpose" })).toHaveValue("Second text");
});

test("history shows a rejection", async ({ openAs }) => {
  const [approver, owner] = [await openAs("approver"), await openAs("model_owner")];
  const versionId = await seedVersion({ status: "in_review" });
  await approver.goto(`/versions/${versionId}`);
  await approver.getByRole("button", { name: "Reject" }).click();
  await approver.getByLabel("Reason").fill("Evaluation is too thin");
  await approver.getByRole("dialog").getByRole("button", { name: "Reject" }).click();
  await expect(approver.getByTestId("status")).toHaveText("Rejected");

  await owner.goto(`/versions/${versionId}`);
  await owner.getByRole("link", { name: "History" }).click();
  const entry = owner.getByRole("listitem").filter({ hasText: "Rejected" });
  await expect(entry).toContainText("Test approver");
  await expect(entry).toContainText("Evaluation is too thin");
  await expectAccessible(owner);
});

test("card, edit form and approval dialog are accessible", async ({ openAs }) => {
  const [owner, approver] = [await openAs("model_owner"), await openAs("approver")];
  const purpose = "# Heading\n\n- [x] done\n\n[docs](https://x.test)\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n`code`";
  const draft = await seedVersion({ purpose });
  const submitted = await seedVersion({ status: "in_review", purpose });
  await owner.goto(`/versions/${draft}/edit`);
  await expect(owner.getByRole("textbox", { name: "Purpose" })).toBeVisible();
  await expectAccessible(owner);
  await owner.goto("/models/new");
  await expect(owner.getByLabel("Model name")).toBeVisible();
  await expectAccessible(owner);
  await approver.goto(`/versions/${submitted}`);
  await expect(approver.getByRole("button", { name: "Approve" })).toBeVisible();
  await expectAccessible(approver);
  await approver.getByRole("button", { name: "Approve" }).click();
  await expect(approver.getByRole("dialog")).toBeVisible();
  await expectAccessible(approver);
});

test("exports can be downloaded", async ({ openAs }) => {
  const page = await openAs("viewer");
  const name = uniqueName("Exported");
  await page.goto(`/versions/${await seedVersion({ name, status: "approved" })}`);
  for (const [label, extension] of [
    ["PDF", "pdf"],
    ["Markdown", "md"],
    ["JSON", "json"],
    ["CycloneDX", "cdx.json"],
    ["SPDX", "spdx3.json"],
  ]) {
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: label, exact: true }).click();
    expect((await download).suggestedFilename()).toBe(`${name.toLowerCase().replaceAll(" ", "-")}-1.0.${extension}`);
  }
});

test("an export after the session has ended leads to the login page", async ({ openAs }) => {
  const page = await openAs("viewer");
  await page.goto(`/versions/${await seedVersion({ status: "approved" })}`);
  await page.context().clearCookies();
  await page.getByRole("link", { name: "PDF", exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
});

test("the history says which findings a check renamed or joined", async ({ openAs }) => {
  const versionId = await seedVersion({ status: "approved" });
  const { model } = await getVersion(ownerDb, versionId);
  const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
  await ownerDb.transaction((tx) =>
    record(tx, {
      action: "check_vulnerabilities",
      modelId: model.id,
      versionId,
      snapshot: {
        serious: [],
        joined: [{ findingId: first, about: "GHSA-1 in torch 1.0", componentKey: "key", others: [second], answersCountFrom: null }],
        renamed: [{ findingId: first, from: "GHSA-1 in torch 1.0", to: "CVE-1 in torch 1.0" }],
      },
    }),
  );
  const page = await openAs("viewer");
  await page.goto(`/versions/${versionId}/history`);
  await page.getByText("1 finding", { exact: true }).click();
  await expect(page.getByText("GHSA-1 in torch 1.0: one other finding is about the same vulnerability")).toBeVisible();
  await expect(page.getByText("GHSA-1 in torch 1.0 is now called CVE-1 in torch 1.0")).toBeVisible();
  await expectAccessible(page);
});

test("retired card warns", async ({ openAs }) => {
  const page = await openAs("viewer");
  await page.goto(`/versions/${await seedVersion({ status: "retired" })}`);
  await expect(page.getByText("Do not use: this version is retired")).toBeVisible();
});

test("model details are saved and shown", async ({ openAs }) => {
  const page = await openAs("model_owner");
  const versionId = await seedVersion();
  await page.goto(`/versions/${versionId}/edit`);
  await page.getByLabel("Licence").fill("Apache-2.0");
  await page.getByLabel("Datasets").fill("Mail 2025 https://x.test/d");
  await page.getByLabel("SHA-256").fill("abc");
  await page.getByLabel("Months the logs are kept").fill("12");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Save card" }).click();
  await expect(page.getByText("Enter the 64 hexadecimal digits of the hash.")).toBeVisible();
  await page.getByLabel("SHA-256").fill("ab".repeat(32));
  await page.getByRole("button", { name: "Save card" }).click();
  const details = page.getByRole("region", { name: "Model details" });
  for (const text of ["Apache-2.0", "Mail 2025", "ab".repeat(32), "12"]) await expect(details).toContainText(text);
  await expectAccessible(page);
});

test("typed text survives the end of the session", async ({ openAs }) => {
  const versionId = await seedVersion();
  const page = await openAs("model_owner");
  await page.goto(`/versions/${versionId}/edit`);
  await page.getByRole("textbox", { name: "Purpose" }).fill("An hour of work");
  const cookies = await page.context().cookies();
  await page.context().clearCookies();
  await page.getByRole("button", { name: "Save card" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Sign in again in another tab");
  await expect(page.getByRole("textbox", { name: "Purpose" })).toHaveValue("An hour of work");
  // Signing in again in another tab gives this tab a session too.
  await page.context().addCookies(cookies);
  await page.getByRole("button", { name: "Save card" }).click();
  await expect(page.getByText("An hour of work")).toBeVisible();
});

test("every tab says which version it shows", async ({ openAs }) => {
  const name = uniqueName("Titled");
  const versionId = await seedVersion({ name });
  const page = await openAs("model_owner");
  const titles = {
    "": `${name} 1.0`,
    "/edit": `Edit ${name} 1.0`,
    "/components": `Components of ${name} 1.0`,
    "/findings": `Vulnerabilities of ${name} 1.0`,
    "/history": `History of ${name} 1.0`,
  };
  for (const [path, title] of Object.entries(titles)) {
    await page.goto(`/versions/${versionId}${path}`);
    await expect(page).toHaveTitle(`${title} | Model Card Registry`);
  }
  await page.goto(`/models/${(await getVersion(ownerDb, versionId)).model.id}`);
  await expect(page).toHaveTitle(`${name} | Model Card Registry`);

  const visitor = await openAs(null);
  await visitor.goto(`/versions/${versionId}`);
  await expect(visitor).toHaveURL(/\/login$/);
  await expect(visitor).toHaveTitle("Sign in | Model Card Registry");
});

test("a long history has pages, and names the uploaded file", async ({ openAs }) => {
  const versionId = await seedVersion();
  const { model } = await getVersion(ownerDb, versionId);
  const entry = { action: "edit", actorId: model.ownerId, modelId: model.id, versionId } as const;
  const componentFile = { name: "first-list.json", sha256: "a".repeat(64), uploadedAt: "2026-12-24T10:00:00.000Z" };
  await ownerDb.transaction(async (tx) => {
    await record(tx, { ...entry, snapshot: { componentFile } });
    for (let i = 0; i < 100; i += 1) await record(tx, { ...entry, reason: `Change ${i}.` });
  });
  const page = await openAs("viewer");
  await page.goto(`/versions/${versionId}/history`);
  await expect(page.getByText("101 entries, page 1 of 2")).toBeVisible();
  await expect(page.getByText("Change 99.")).toBeVisible();
  await expect(page.getByText("first-list.json")).toHaveCount(0);
  await page.getByRole("link", { name: "Next page" }).click();
  await expect(page.getByText("Uploaded file: first-list.json")).toBeVisible();
  await expect(page.getByText("Change 99.")).toHaveCount(0);
});
