import { expect, test } from "vitest";
import { messageFor } from "@/app/login/message";

test("a refused address is not called a wrong password", () => {
  // Better Auth answers with 403 if the app is opened at another address than the configured one.
  expect(messageFor(403)).toContain("address");
  expect(messageFor(403)).not.toContain("incorrect");
  for (const status of [400, 401, 422]) expect(messageFor(status)).toBe("Email or password is incorrect.");
  expect(messageFor(429)).toContain("Too many attempts");
  expect(messageFor(500)).toContain("Something went wrong");
});
