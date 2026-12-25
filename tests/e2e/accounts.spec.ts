import { readFileSync } from "node:fs";
import { PASSWORD, emailOf, makeUser, uniqueName } from "./database";
import { expect, signIn, submitLogin, test } from "./helpers";

const NEW_PASSWORD = "another long password";
const NOT_FOUND = [/404/];

test("anonymous visitor goes to login", async ({ openAs }) => {
  const page = await openAs(null);
  await page.goto("/users");
  await expect(page).toHaveURL(/\/login$/);
});

test("only people who are signed in see the version", async ({ openAs }) => {
  const { version } = JSON.parse(readFileSync("package.json", "utf8"));
  const visitor = await openAs(null);
  await visitor.goto("/login");
  await expect(visitor.getByRole("button", { name: "Sign in" })).toBeVisible();
  expect(await visitor.content()).not.toContain(`Model Card Registry ${version}`);
  const page = await openAs("viewer");
  await page.goto("/");
  await expect(page.getByRole("contentinfo")).toHaveText(`Model Card Registry ${version}`);
});

test.describe("refused logins", () => {
  test.use({ allowedErrors: [/401/] });

  test("login errors are generic", async ({ openAs }) => {
    const page = await openAs(null);
    for (const [email, password] of [
      ["nobody@example.test", PASSWORD],
      [emailOf("viewer"), "not the right password"],
    ]) {
      await submitLogin(page, email, password);
      await expect(page.getByRole("main").getByRole("alert")).toHaveText("Email or password is incorrect.");
    }
  });
});

test("signing out ends the session", async ({ openAs }) => {
  const user = await makeUser("viewer");
  const page = await openAs(null);
  await signIn(page, user.email, PASSWORD);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
});

test("admin manages accounts", async ({ openAs }) => {
  const page = await openAs("admin");
  const name = uniqueName("Vera");
  const email = `${name.replaceAll(" ", ".").toLowerCase()}@example.test`;
  await page.goto("/users");

  await page.getByRole("button", { name: "Add user" }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("short");
  await page.getByRole("button", { name: "Create user" }).click();
  await expect(page.getByText("Use at least 12 characters.")).toBeVisible();
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create user" }).click();
  const accounts = page.getByRole("table", { name: "Users" });
  const row = accounts.getByRole("row").filter({ hasText: email });
  await expect(row).toContainText("Viewer");

  await page.getByRole("button", { name: `Edit ${name}` }).click();
  await page.getByRole("combobox", { name: "Role" }).click();
  await page.getByRole("option", { name: "Approver" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(row).toContainText("Approver");

  await page.getByRole("button", { name: `Edit ${name}` }).click();
  await page.getByRole("combobox", { name: "Access" }).click();
  await page.getByRole("option", { name: "Deactivated" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(row).toContainText("Deactivated");

  const history = page.getByRole("table", { name: "Account history" }).getByRole("row").filter({ hasText: name });
  await expect(history).toHaveCount(3);
  await expect(history.nth(0)).toContainText("Approver, deactivated");
  await expect(history.nth(1)).toContainText("Approver, active");
  await expect(history.nth(2)).toContainText("Viewer, active");
});

test("admin sets a new password", async ({ openAs }) => {
  const user = await makeUser("viewer");
  const page = await openAs("admin");
  await page.goto("/users");
  await page.getByRole("button", { name: `Set password for ${user.name}` }).click();
  await page.getByLabel("New password").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Set password", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await signIn(await openAs(null), user.email, NEW_PASSWORD);
});

test.describe("missing rights", () => {
  test.use({ allowedErrors: NOT_FOUND });

  for (const role of ["viewer", "model_owner", "approver"] as const)
    test(`other roles cannot open users: ${role}`, async ({ openAs }) => {
      const page = await openAs(role);
      await page.goto("/users");
      await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
      await page.goto("/");
      await expect(page.getByRole("link", { name: "Account" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Users" })).toHaveCount(0);
    });
});

test.describe("password change", () => {
  test.use({ allowedErrors: [/401/] });

  test("user changes password", async ({ openAs }) => {
    const user = await makeUser("viewer");
    const page = await openAs(null);
    await signIn(page, user.email, PASSWORD);
    await page.getByRole("link", { name: "Account" }).click();
    await page.getByLabel("Current password").fill("not the right password");
    await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
    await page.getByLabel("Repeat new password").fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText("This is not your current password.")).toBeVisible();

    await page.getByLabel("Current password").fill(PASSWORD);
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText("Your password was changed. Please sign in again.")).toBeVisible();

    await submitLogin(page, user.email, PASSWORD);
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("Email or password is incorrect.");
    await signIn(page, user.email, NEW_PASSWORD);
  });
});

test("security headers", async ({ request }) => {
  const [first, second] = [await request.get("/login"), await request.get("/login")];
  const headers = first.headers();
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["x-powered-by"]).toBeUndefined();
  const policy = headers["content-security-policy"];
  for (const rule of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'"])
    expect(policy).toContain(rule);
  const nonce = (value: string) => /'nonce-([^']+)'/.exec(value)?.[1];
  expect(nonce(policy)).toBeTruthy();
  expect(nonce(policy)).not.toBe(nonce(second.headers()["content-security-policy"]));
});

test("dialogs work under the strict policy", async ({ openAs }) => {
  // Any blocked style or script fails this test through the `openAs` fixture.
  const page = await openAs("admin");
  await page.setViewportSize({ width: 900, height: 300 });
  await page.goto("/users");
  await page.getByRole("button", { name: "Add user" }).click();
  await page.getByRole("combobox", { name: "Role" }).click();
  await expect(page.getByRole("option", { name: "Approver" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("option")).toHaveCount(0);

  await expect(page.locator("body")).toHaveCSS("overflow", "hidden");
  await page.mouse.move(5, 150);
  await page.mouse.wheel(0, 500);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("a role that was not saved is forgotten", async ({ openAs }) => {
  const user = await makeUser("viewer");
  const page = await openAs("admin");
  await page.goto("/users");
  const role = page.getByRole("combobox", { name: "Role" });
  for (const button of [`Edit ${user.name}`, "Add user"]) {
    await page.getByRole("button", { name: button }).click();
    await role.click();
    await page.getByRole("option", { name: "Admin" }).click();
    await expect(role).toHaveText("Admin");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await page.getByRole("button", { name: button }).click();
    await expect(role).toHaveText("Viewer");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
  }
});

test("dialogs can be scrolled in a small window", async ({ openAs }) => {
  const page = await openAs("admin");
  await page.setViewportSize({ width: 683, height: 330 });
  await page.goto("/users");
  await page.getByRole("button", { name: "Add user" }).click();
  await page.getByRole("button", { name: "Create user" }).click();
  await expect(page.getByText("Enter a name.")).toBeVisible();
});
