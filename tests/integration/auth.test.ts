import { expect, test, vi } from "vitest";
import { sessions } from "@/db/auth-schema";
import { createDb } from "@/db/client";
import { getActor } from "@/lib/actor";
import { createAuth } from "@/lib/auth";
import { env } from "@/lib/env";
import { changeOwnPassword, setPassword, updateUser } from "@/services/users";
import { NEW_PASSWORD, PASSWORD, authRequest, makeAccount, sessionFor, signIn } from "./auth-helpers";
import { db, makeUser } from "./helpers";

const EMAIL = "ana@example.test";

test("created user can sign in", async () => {
  const id = await makeAccount("viewer", EMAIL);
  const response = await signIn(EMAIL);
  expect(response.status).toBe(200);
  const cookie = response.headers.getSetCookie().join("\n");
  expect(cookie).toMatch(/HttpOnly/i);
  expect(cookie).toMatch(/SameSite=Lax/i);
  expect(await getActor(await sessionFor(EMAIL))).toEqual({ id, role: "viewer" });
});

test("no actor without a session", async () => expect(await getActor(new Headers())).toBeNull());

test("signing out ends the session", async () => {
  await makeAccount("viewer", EMAIL);
  const headers = await sessionFor(EMAIL);
  const response = await authRequest("/sign-out", { headers: { cookie: headers.get("cookie")! } });
  expect(response.status).toBe(200);
  expect(await getActor(headers)).toBeNull();
});

test.each([
  ["POST", "/sign-up/email"],
  ["POST", "/update-user"],
  ["POST", "/change-password"],
  ["POST", "/admin/impersonate-user"],
  ["GET", "/list-sessions"],
  ["GET", "/get-session"],
  ["GET", "/sign-in/email"],
  ["POST", "/sign-in/social"],
  ["POST", "/sign-in/email/../../update-user"],
])("only two auth endpoints are reachable: %s %s is not", async (method, path) =>
  expect((await authRequest(path, { method })).status).toBe(404),
);

test("the two allowed auth endpoints are reachable", async () => {
  expect((await signIn("nobody@example.test")).status).toBe(401);
  expect((await authRequest("/sign-out")).status).not.toBe(404);
});

test("unknown email and wrong password look the same", async () => {
  await makeAccount("viewer", EMAIL);
  const unknown = await signIn("nobody@example.test");
  const wrong = await signIn(EMAIL, "not the right password");
  expect([unknown.status, await unknown.json()]).toEqual([wrong.status, await wrong.json()]);
});

test("sign-in is rate limited", async () => {
  const from = { "x-forwarded-for": "203.0.113.7" };
  const statuses: number[] = [];
  for (let i = 0; i < 11; i++) statuses.push((await signIn("nobody@example.test", "wrong", from)).status);
  expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
  expect(statuses[10]).toBe(429);
  const other = await signIn("nobody@example.test", "wrong", { "x-forwarded-for": "203.0.113.8" });
  expect(other.status).toBe(401);
});

test("rate limit sees through the proxy", async () => {
  const auth = createAuth(db, { ...env(), TRUSTED_PROXIES: ["10.0.0.0/8"] });
  // The outer proxy appends the client, the inner one appends the outer proxy.
  const attempt = async (claimed: string, client: string) => {
    const headers = { "x-forwarded-for": `${claimed}, ${client}, 10.0.0.5` };
    return (await signIn("nobody@example.test", "wrong", headers, auth)).status;
  };
  for (let i = 0; i < 10; i++) expect(await attempt(`198.51.100.${i}`, "203.0.113.7")).toBe(401);
  expect(await attempt("198.51.100.99", "203.0.113.7")).toBe(429);
  expect(await attempt("198.51.100.99", "203.0.113.8")).toBe(401);
});

test("inactive user cannot sign in", async () => {
  const admin = await makeUser("admin");
  const id = await makeAccount("viewer", EMAIL);
  await updateUser(db, admin, id, { role: "viewer", isActive: false });
  expect((await signIn(EMAIL)).status).toBe(401);
  expect(await db.select().from(sessions)).toEqual([]);
});

test("deactivation ends access for good", async () => {
  const admin = await makeUser("admin");
  const id = await makeAccount("viewer", EMAIL);
  const headers = await sessionFor(EMAIL);
  await updateUser(db, admin, id, { role: "viewer", isActive: false });
  expect(await getActor(headers)).toBeNull();
  await updateUser(db, admin, id, { role: "viewer", isActive: true });
  expect(await getActor(headers)).toBeNull();
});

test("role change applies immediately", async () => {
  const admin = await makeUser("admin");
  const id = await makeAccount("viewer", EMAIL);
  const headers = await sessionFor(EMAIL);
  await updateUser(db, admin, id, { role: "approver", isActive: true });
  expect(await getActor(headers)).toEqual({ id, role: "approver" });
});

test("password reset ends sessions", async () => {
  const admin = await makeUser("admin");
  const id = await makeAccount("viewer", EMAIL);
  const headers = await sessionFor(EMAIL);
  await setPassword(db, admin, id, NEW_PASSWORD);
  expect(await getActor(headers)).toBeNull();
  expect((await signIn(EMAIL, PASSWORD)).status).toBe(401);
  expect((await signIn(EMAIL, NEW_PASSWORD)).status).toBe(200);
});

test("own password change", async () => {
  const actor = { id: await makeAccount("viewer", EMAIL), role: "viewer" } as const;
  const [first, second] = [await sessionFor(EMAIL), await sessionFor(EMAIL)];
  await expect(changeOwnPassword(db, actor, "not the right password", NEW_PASSWORD)).rejects.toMatchObject({
    fields: { currentPassword: expect.any(String) },
  });
  expect(await getActor(first)).toEqual(actor);

  await changeOwnPassword(db, actor, PASSWORD, NEW_PASSWORD);
  expect(await getActor(first)).toBeNull();
  expect(await getActor(second)).toBeNull();
  expect((await signIn(EMAIL, PASSWORD)).status).toBe(401);
  expect((await signIn(EMAIL, NEW_PASSWORD)).status).toBe(200);
});

test("wrong current passwords are limited", async () => {
  const actor = { id: await makeAccount("viewer", EMAIL), role: "viewer" } as const;
  const headers = await sessionFor(EMAIL);
  const guess = () => changeOwnPassword(db, actor, "not the right password", NEW_PASSWORD).catch(() => null);
  for (let i = 0; i < 4; i++) await guess();
  expect(await getActor(headers)).toEqual(actor);
  await guess();
  expect(await getActor(headers)).toBeNull();

  // The count starts again after the sessions were ended.
  const again = await sessionFor(EMAIL);
  await guess();
  expect(await getActor(again)).toEqual(actor);
});

test("a failing database is logged without personal data", async () => {
  const logged: unknown[] = [];
  const spies = (["error", "warn", "log"] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation((...args) => void logged.push(...args)),
  );
  const { db: unreachable, pool } = createDb("postgresql://nobody:nothing@localhost:1/none");
  const response = await signIn(EMAIL, PASSWORD, {}, createAuth(unreachable, env()));
  await pool.end();
  spies.forEach((spy) => spy.mockRestore());
  expect(response.status).toBe(500);
  expect(logged.length).toBeGreaterThan(0);
  const text = logged.map((entry) => (entry instanceof Error ? entry.stack : JSON.stringify(entry))).join("\n");
  expect(text).not.toContain(EMAIL);
  expect(text).not.toContain(PASSWORD);
});
