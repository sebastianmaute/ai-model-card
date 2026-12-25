import { DrizzleQueryError } from "drizzle-orm";
import { redirect } from "next/navigation";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PermissionDenied, ValidationFailed } from "@/domain/errors";
import { logError, runAction } from "@/lib/action-result";

const HASH = "salt:0123456789abcdef";
const CARD_TEXT = "Confidential purpose of the model";

function databaseFailure(): Error {
  const cause = Object.assign(new Error(`duplicate key: ${CARD_TEXT}`), {
    code: "23505",
    constraint: "models_name_unique",
    detail: `Key (name)=(${CARD_TEXT}) already exists.`,
  });
  return new DrizzleQueryError("insert into accounts values ($1, $2)", [HASH, CARD_TEXT], cause);
}

let logged = "";
beforeEach(() => {
  logged = "";
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    logged += args.map((arg) => (arg instanceof Error ? arg.stack : JSON.stringify(arg) ?? String(arg))).join(" ");
  });
});
afterEach(() => vi.restoreAllMocks());

const fail = (error: unknown) => runAction(async () => Promise.reject(error));

test("success", async () => {
  expect(await runAction(async () => {})).toEqual({ ok: true });
  expect(await runAction(async () => 5)).toEqual({ ok: true, data: 5 });
});

test("expected refusals keep their message and fields", async () => {
  expect(await fail(new PermissionDenied())).toEqual({ ok: false, message: "You are not allowed to do this." });
  expect(await fail(new ValidationFailed({ name: "Enter a name." }))).toEqual({
    ok: false,
    message: "Please check the marked fields.",
    fields: { name: "Enter a name." },
  });
  expect(logged).toBe("");
});

test("unexpected errors are hidden", async () => {
  const result = await fail(new Error("connection to 10.0.0.1 refused"));
  expect(result).toEqual({ ok: false, message: "Something went wrong. Please try again." });
  expect(logged).not.toBe("");
});

test("logs contain no data", async () => {
  await fail(databaseFailure());
  expect(logged).toContain("23505");
  expect(logged).toContain("models_name_unique");
  expect(logged).toContain("action-result.test");
  expect(logged).not.toContain(HASH);
  expect(logged).not.toContain(CARD_TEXT);
});

test("a message with several lines is not taken for stack frames", () => {
  logError(new Error(`first\n    at ${CARD_TEXT}`));
  expect(logged).not.toContain(CARD_TEXT);
});

test("values that are not errors are logged safely", () => {
  logError(CARD_TEXT);
  expect(logged).not.toContain(CARD_TEXT);
});

test("redirects pass through", async () => {
  await expect(runAction(async () => redirect("/login"))).rejects.toMatchObject({
    digest: expect.stringContaining("NEXT_REDIRECT"),
  });
});
