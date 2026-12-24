import type { Page } from "@playwright/test";
import { uniqueName } from "./database";
import { expect, test } from "./helpers";

async function openCard(page: Page): Promise<string> {
  await page.goto("/models/new");
  await page.getByLabel("Model name").fill(uniqueName("Unsaved"));
  await page.getByLabel("Version").fill("1.0");
  await page.getByRole("button", { name: "Create model" }).click();
  await page.getByRole("link", { name: "Edit card" }).click();
  await expect(page.getByRole("button", { name: "Save card" })).toBeVisible();
  return page.url();
}

/** Answers the browser's questions, and counts them. */
function answerQuestions(page: Page) {
  const state = { count: 0, leave: false };
  page.on("dialog", async (dialog) => {
    state.count += 1;
    await (state.leave ? dialog.accept() : dialog.dismiss());
  });
  return state;
}

test("leaving a changed card asks first, by link, back and reload", async ({ openAs }) => {
  const page = await openAs("model_owner");
  const questions = answerQuestions(page);
  const address = await openCard(page);
  const purpose = page.getByRole("textbox", { name: "Purpose" });
  await purpose.fill("Two hours of work");
  const registry = page.getByRole("link", { name: "Registry", exact: true });

  await registry.click();
  await expect.poll(() => questions.count).toBe(1);
  await page.evaluate(() => window.history.back());
  await expect.poll(() => questions.count).toBe(2);
  await page.evaluate(() => window.location.reload());
  await expect.poll(() => questions.count).toBe(3);
  expect(page.url()).toBe(address);
  await expect(purpose).toHaveValue("Two hours of work");

  questions.leave = true;
  await registry.click();
  await expect(page.getByRole("heading", { name: "Registry" })).toBeVisible();
  expect(questions.count).toBe(4);
});

test("without changes, and after saving, nobody is asked", async ({ openAs }) => {
  const page = await openAs("model_owner");
  const questions = answerQuestions(page);
  const address = await openCard(page);
  await page.getByRole("link", { name: "Registry", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Registry" })).toBeVisible();
  await page.goto(address);
  await page.getByRole("textbox", { name: "Purpose" }).fill("Saved");
  await page.getByRole("button", { name: "Save card" }).click();
  await expect(page.getByRole("link", { name: "Edit card" })).toBeVisible();
  await page.getByRole("link", { name: "Registry", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Registry" })).toBeVisible();
  expect(questions.count).toBe(0);
});

test("a click beside a dialog only closes it while it is empty", async ({ openAs }) => {
  const page = await openAs("admin");
  await page.goto("/users");
  const open = page.getByRole("button", { name: "Add user" });
  const dialog = page.getByRole("dialog");
  await open.click();
  await page.mouse.click(5, 5);
  await expect(dialog).toHaveCount(0);
  await open.click();
  await dialog.getByLabel("Name").fill("Somebody");
  await page.mouse.click(5, 5);
  await expect(dialog.getByLabel("Name")).toHaveValue("Somebody");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
});

test.describe("without a connection", () => {
  test.use({ allowedErrors: [/Failed to load resource/] });

  test("signing in and out says so, and can be repeated", async ({ openAs }) => {
    const visitor = await openAs(null);
    await visitor.goto("/login");
    await visitor.route("**/api/auth/**", (route) => route.abort());
    await visitor.getByLabel("Email").fill("someone@example.test");
    await visitor.getByLabel("Password").fill("some password");
    const signIn = visitor.getByRole("button", { name: "Sign in" });
    await signIn.click();
    await expect(visitor.getByText("The server could not be reached. Please try again.")).toBeVisible();
    await expect(signIn).toBeEnabled();

    const user = await openAs("viewer");
    await user.goto("/");
    await user.route("**/api/auth/**", (route) => route.abort());
    await user.getByRole("button", { name: "Sign out" }).click();
    await expect(user.getByText("Signing out failed. You are still signed in.")).toBeVisible();
  });
});

test.describe("after an update of the app", () => {
  test.use({ allowedErrors: [/Failed to load resource/] });

  test("a page from before says so, and keeps the text", async ({ openAs }) => {
    const page = await openAs("model_owner");
    await openCard(page);
    const purpose = page.getByRole("textbox", { name: "Purpose" });
    await purpose.fill("Typed before the update");
    // The answer of a server that does not know the action of an older page.
    await page.route("**/edit", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 404, headers: { "x-nextjs-action-not-found": "1" }, contentType: "text/plain", body: "Server action not found." })
        : route.fallback(),
    );
    await page.getByRole("button", { name: "Save card" }).click();
    await expect(page.getByText("The app was updated after you opened this page, so nothing was saved.")).toBeVisible();
    await expect(purpose).toHaveValue("Typed before the update");
  });

  test("a refused address is not called a wrong password", async ({ openAs }) => {
    const page = await openAs(null);
    await page.goto("/login");
    await page.route("**/api/auth/**", (route) => route.fulfill({ status: 403, json: { message: "Invalid origin" } }));
    await page.getByLabel("Email").fill("someone@example.test");
    await page.getByLabel("Password").fill("some password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText(/The app does not accept sign-ins from this address/)).toBeVisible();
  });
});
