import { saveComponents } from "@/services/components";
import { listComponents } from "@/services/component-rows";
import { ownerDb, seedVersion, userId } from "./database";
import { expect, expectAccessible, test } from "./helpers";

const SAMPLE = "tests/samples/sbom/syft-cyclonedx.json";
const namesOf = async (versionId: string) => (await listComponents(ownerDb, versionId)).map(({ name }) => name);

test("an owner uploads a file after seeing what it contains", async ({ openAs }) => {
  const page = await openAs("model_owner");
  const versionId = await seedVersion();
  await page.goto(`/versions/${versionId}`);
  await page.getByRole("link", { name: "Components" }).click();
  await expect(page.getByText("No components listed, so vulnerabilities are not checked")).toBeVisible();
  await page.getByLabel("CycloneDX or SPDX file").setInputFiles(SAMPLE);
  await page.getByRole("button", { name: "Preview" }).click();

  const preview = page.getByRole("region", { name: "Preview" });
  await expect(preview).toContainText("4 packages recognised");
  await expect(preview).toContainText("2 entries will not be in the list");
  await expect(preview).toContainText("debian: Not a package");
  await preview.getByText("4 names and versions").click();
  await expect(preview).toContainText("Debian:12: openssl 3.0.11-1~deb12u2");
  await expectAccessible(page);
  expect(await namesOf(versionId)).toEqual([]);

  await page.getByRole("button", { name: "Save list" }).click();
  const table = page.getByRole("table", { name: "Components" });
  await expect(table.getByRole("row")).toHaveCount(5);
  await expect(table).toContainText("libssl3");
  await expect(page.getByText("syft-cyclonedx.json")).toBeVisible();
  expect(await namesOf(versionId)).toEqual(["apt", "bash", "libssl3", "torch"]);
});

test("a file that cannot be read gives a clear message", async ({ openAs }) => {
  const page = await openAs("model_owner");
  await page.goto(`/versions/${await seedVersion()}/components`);
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByText("Choose a file.")).toBeVisible();
  await page.getByLabel("CycloneDX or SPDX file").setInputFiles({
    name: "bom.xml",
    mimeType: "text/xml",
    buffer: Buffer.from("<bom/>"),
  });
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByText("This is an XML file. Create it as JSON instead.").first()).toBeVisible();
  // Nearly the limit, so that the size allowed for requests is tested too.
  const large = Buffer.from(JSON.stringify({ bomFormat: "CycloneDX", components: [], x: "x".repeat(4_990_000) }));
  await page.getByLabel("CycloneDX or SPDX file").setInputFiles({ name: "a.json", mimeType: "application/json", buffer: large });
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByText("0 packages recognised")).toBeVisible();
});

test("an owner adds and removes a package by hand", async ({ openAs }) => {
  const page = await openAs("model_owner");
  const versionId = await seedVersion();
  await page.goto(`/versions/${versionId}/components`);
  await page.getByLabel("Name", { exact: true }).fill("torch");
  await page.getByLabel("Version", { exact: true }).fill("latest");
  await page.getByRole("button", { name: "Add package" }).click();
  await expect(page.getByText("Enter an exact version, for example 2.5.0.")).toBeVisible();
  await page.getByLabel("Version", { exact: true }).fill("2.5.0");
  await page.getByRole("button", { name: "Add package" }).click();
  await expect(page.getByRole("cell", { name: "torch", exact: true })).toBeVisible();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Remove torch 2.5.0" }).click();
  await expect(page.getByText("No components listed, so vulnerabilities are not checked")).toBeVisible();
  expect(await namesOf(versionId)).toEqual([]);
});

test("others, and versions that are not drafts, only show the list", async ({ openAs }) => {
  const versionId = await seedVersion();
  const component = { type: "pypi", name: "torch", version: "2.5.0", release: null, sourceName: null, sourceVersion: null, isInternal: false };
  const actor = { id: await userId("model_owner"), role: "model_owner" } as const;
  await saveComponents(ownerDb, actor, versionId, { components: [component], file: null, expectedRevision: 1 });
  const viewer = await openAs("viewer");
  await viewer.goto(`/versions/${versionId}/components`);
  await expect(viewer.getByRole("cell", { name: "torch", exact: true })).toBeVisible();
  await expect(viewer.getByRole("button", { name: /Preview|Add|Remove/ })).toHaveCount(0);

  const owner = await openAs("model_owner");
  await owner.goto(`/versions/${await seedVersion({ status: "approved" })}/components`);
  await expect(owner.getByText("No components listed, so vulnerabilities are not checked")).toBeVisible();
  await expect(owner.getByRole("button", { name: /Preview|Add|Remove/ })).toHaveCount(0);
});

test("the preview always belongs to the chosen file", async ({ openAs }) => {
  const page = await openAs("model_owner");
  await page.goto(`/versions/${await seedVersion()}/components`);
  const file = page.getByLabel("CycloneDX or SPDX file");
  await file.setInputFiles(SAMPLE);
  let answer = () => {};
  const waiting = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/components", async (route) => {
    if (route.request().method() === "POST") await waiting;
    await route.continue();
  });
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(file).toBeDisabled();
  answer();
  await expect(page.getByRole("region", { name: "Preview" })).toBeVisible();
  await expect(file).toBeEnabled();
});

test("the page keeps its title while a change is saved", async ({ openAs }) => {
  const page = await openAs("model_owner");
  await page.goto(`/versions/${await seedVersion()}/components`);
  await expect(page).toHaveTitle(/^Components of /);
  const titles = await page.evaluateHandle(() => {
    const seen = new Set<string>();
    new MutationObserver(() => seen.add(document.title)).observe(document.documentElement, { childList: true, subtree: true });
    return seen;
  });
  for (const name of ["torch", "numpy", "scipy"]) {
    await page.getByLabel("Name", { exact: true }).fill(name);
    await page.getByLabel("Version", { exact: true }).fill("2.5.0");
    await page.getByRole("button", { name: "Add package" }).click();
    await expect(page.getByRole("cell", { name, exact: true })).toBeVisible();
  }
  const shown = await titles.evaluate((seen) => [...seen]);
  expect(shown).toEqual([await page.title()]);
});
