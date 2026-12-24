import { createPrivateKey } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Download, Page } from "@playwright/test";
import { checkEvidence } from "@/evidence/check";
import { createModel } from "@/services/registry";
import { createCa } from "../certificate-authority";
import { openServer } from "../http-server";
import { createTimestampService } from "../timestamp-service";
import { ownerDb, uniqueName, userId } from "./database";
import { expect, expectAccessible, test } from "./helpers";

// These tests change settings for the whole installation, so they run one after the other, after all others.
test.describe.configure({ mode: "serial" });

const NAME = "Model Card Registry";
const contentOf = async (download: Promise<Download>) => readFileSync(await (await download).path(), "utf8");

let provider: Awaited<ReturnType<typeof openServer>>;
test.beforeAll(async () => {
  const answer = await createTimestampService({ validTo: new Date("2040-05-12T00:00:00Z") });
  provider = await openServer(async ({ body }) => ({ body: await answer(body) }));
});
test.afterAll(() => provider.close());

async function openSettings(open: Promise<Page>): Promise<Page> {
  const page = await open;
  await page.goto("/");
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  return page;
}

test("Trust and save appears only after a test, and disappears when the address changes", async ({ openAs }) => {
  const page = await openSettings(openAs("admin"));
  const trust = page.getByRole("button", { name: "Trust and save" });
  await expect(trust).toHaveCount(0);
  await page.getByLabel("Address").fill("http://127.0.0.1:1");
  await page.getByRole("button", { name: "Test", exact: true }).click();
  await expect(page.getByText("The service could not be reached.")).toBeVisible();
  await expect(trust).toHaveCount(0);

  await page.getByLabel("Address").fill(provider.url);
  await page.getByRole("button", { name: "Test", exact: true }).click();
  await expect(trust).toBeVisible();
  await page.getByLabel("Address").fill(`${provider.url}/other`);
  await expect(trust).toHaveCount(0);
});

test("an admin trusts a provider, gets a certificate and downloads a package", async ({ openAs }) => {
  const page = await openSettings(openAs("admin"));
  await page.getByLabel("Address").fill(provider.url);
  await page.getByRole("button", { name: "Test", exact: true }).click();
  await expect(page.getByText("Signed by “Test Timestamp Service”, issued by “Test CA”, expires 12 May 2040")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Trust and save" }).click();
  await expect(page.getByRole("table", { name: "Trusted certificates" })).toContainText("Test Timestamp Service");
  await expect(page.getByText(`Current provider: ${provider.url}`)).toBeVisible();

  const request = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download request" }).click();
  expect((await request).suggestedFilename()).toBe("model-card-registry.csr");
  expect(await contentOf(request)).toContain("BEGIN CERTIFICATE REQUEST");

  const ca = await createCa();
  const key = createPrivateKey(readFileSync("tests/e2e/.auth/evidence-key.pem"));
  const upload = async (text: string) => {
    await page.getByLabel("Certificate file").setInputFiles({ name: "answer.pem", mimeType: "text/plain", buffer: Buffer.from(text) });
    await page.getByRole("button", { name: "Upload certificate" }).click();
  };
  await upload(ca.pem);
  await expect(page.getByText("The first certificate must be the one for this app's signing key.")).toBeVisible();
  await upload(await ca.certify(NAME, key));
  await expect(page.getByText(`“${NAME}”, issued by “Test Company CA”, expires`)).toBeVisible();
  await expect(page.getByRole("table", { name: "Changes" }).getByRole("row")).toHaveCount(3);
  await expectAccessible(page);

  const ownerId = await userId("model_owner");
  const model = { name: uniqueName("Certified"), origin: "in_house", provider: null, ownerId, label: "1.0", risk: "low" } as const;
  const { versionId } = await createModel(ownerDb, { id: ownerId, role: "model_owner" }, model);
  await page.goto(`/versions/${versionId}`);
  const evidence = page.waitForEvent("download");
  await page.getByRole("button", { name: "Evidence package" }).click();
  const file = JSON.parse(await contentOf(evidence));
  expect(file.signatures[0].timestamps).toHaveLength(1);
  const findings = await checkEvidence(file, { ca: [ca.pem], signer: NAME });
  expect(findings.filter(({ result }) => result === "failed")).toEqual([]);
});

test("an approver sees the trusted certificates on Integrity, but no buttons", async ({ openAs }) => {
  const page = await openAs("approver");
  await page.goto("/integrity");
  await expect(page.getByRole("table", { name: "Trusted certificates" })).toContainText("Test Timestamp Service");
  await expect(page.getByRole("table", { name: "Changes" })).toContainText("Test admin");
  await expect(page.getByText("The daily command pnpm anchor-history adds them.")).toBeVisible();
  await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
  await expectAccessible(page);
});

test("stop trusting asks first and says what happens", async ({ openAs }) => {
  const page = await openSettings(openAs("admin"));
  await page.getByRole("button", { name: "Switch off" }).click();
  await expect(page.getByRole("dialog")).toContainText("no new timestamps");
  await page.getByRole("dialog").getByRole("button", { name: "Switch off" }).click();
  await expect(page.getByText("No provider is chosen.")).toBeVisible();
  await page.getByRole("button", { name: "Stop trusting Test Timestamp Service" }).click();
  await expect(page.getByRole("dialog")).toContainText("will be reported as “unexpected signer”");
  await expect(page.getByRole("dialog")).toContainText("its new timestamps will be refused");
  await expectAccessible(page);
  await page.getByRole("dialog").getByRole("button", { name: "Stop trusting" }).click();
  await expect(page.getByText("No certificate is trusted")).toBeVisible();
  await page.getByRole("button", { name: "Remove certificate" }).click();
  await expect(page.getByText("Packages are signed without a certificate.")).toBeVisible();
});

test.describe("without the right role", () => {
  test.use({ allowedErrors: [/404/] });

  for (const role of ["viewer", "model_owner", "approver"] as const)
    test(`others do not see the page: ${role}`, async ({ openAs }) => {
      const page = await openAs(role);
      await page.goto("/");
      await expect(page.getByRole("link", { name: "Account" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Settings" })).toHaveCount(0);
      await page.goto("/settings");
      await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    });
});
