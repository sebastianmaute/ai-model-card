import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page } from "@playwright/test";
import type { Role } from "@/domain/lifecycle";

export { expect };

export const sessionFile = (role: Role): string => `tests/e2e/.auth/${role}.json`;

const randomByte = () => Math.floor(Math.random() * 256);

type Fixtures = {
  /** Browser errors this test expects. Any other error fails it. */
  allowedErrors: RegExp[];
  /** Opens a separate browser session, signed in with the shared user of a role. */
  openAs: (role: Role | null) => Promise<Page>;
};

/** Fails a test on any browser error, which includes everything the security policy blocks. */
export const test = base.extend<Fixtures>({
  allowedErrors: [[], { option: true }],
  openAs: async ({ browser, allowedErrors }, provide) => {
    const errors: string[] = [];
    const contexts: { close: () => Promise<void> }[] = [];
    await provide(async (role) => {
      const context = await browser.newContext({
        storageState: role ? sessionFile(role) : undefined,
        // Each session looks like another computer, so that the login limit can stay on.
        extraHTTPHeaders: { "x-forwarded-for": `10.${randomByte()}.${randomByte()}.${randomByte()}` },
      });
      contexts.push(context);
      const page = await context.newPage();
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      page.on("pageerror", (error) => errors.push(String(error)));
      await page.addInitScript(() => {
        document.addEventListener("securitypolicyviolation", (event) =>
          console.error(`securitypolicyviolation: ${event.violatedDirective} ${event.blockedURI}`),
        );
      });
      return page;
    });
    await Promise.all(contexts.map((context) => context.close()));
    expect(errors.filter((error) => !allowedErrors.some((allowed) => allowed.test(error)))).toEqual([]);
  },
});

/** Fills in the login form. Only for tests about signing in; others use a saved session. */
export async function submitLogin(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export async function signIn(page: Page, email: string, password: string): Promise<void> {
  await submitLogin(page, email, password);
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
}

export async function expectAccessible(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const serious = violations.filter(({ impact }) => impact === "serious" || impact === "critical");
  expect(serious.map(({ id, nodes }) => ({ id, where: nodes.map((node) => node.html) }))).toEqual([]);
}
