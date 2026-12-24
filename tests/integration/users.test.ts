import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { users } from "@/db/auth-schema";
import { historyEntries } from "@/db/schema";
import { NotFound, PermissionDenied, ValidationFailed } from "@/domain/errors";
import type { Role } from "@/domain/lifecycle";
import { changeOwnPassword, createUser, listUsers, setPassword, updateUser } from "@/services/users";
import { NEW_PASSWORD, PASSWORD, makeAccount } from "./auth-helpers";
import { db, makeUser } from "./helpers";

const input = { email: "ana@x.test", name: "Ana", password: PASSWORD, role: "viewer" as const };

test.each(["viewer", "model_owner", "approver"] as Role[])("only admins manage accounts: %s", async (role) => {
  const actor = await makeUser(role);
  const attempts = [
    createUser(db, actor, input),
    updateUser(db, actor, actor.id, { role: "admin", isActive: true }),
    setPassword(db, actor, actor.id, NEW_PASSWORD),
    listUsers(db, actor),
  ];
  for (const attempt of await Promise.allSettled(attempts))
    expect(attempt).toMatchObject({ status: "rejected", reason: expect.any(PermissionDenied) });
});

test("last active admin is protected", async () => {
  const admin = await makeUser("admin");
  const inactive = await makeUser("admin");
  await updateUser(db, admin, inactive.id, { role: "admin", isActive: false });
  for (const change of [{ role: "viewer", isActive: true }, { role: "admin", isActive: false }] as const)
    await expect(updateUser(db, admin, admin.id, change)).rejects.toThrow(ValidationFailed);
});

test("two admins cannot demote each other at once", async () => {
  const [a, b] = [await makeUser("admin"), await makeUser("admin")];
  const results = await Promise.allSettled([
    updateUser(db, a, b.id, { role: "viewer", isActive: true }),
    updateUser(db, b, a.id, { role: "viewer", isActive: true }),
  ]);
  expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(await db.select().from(users).where(eq(users.role, "admin"))).toHaveLength(1);
});

test("an admin who was just demoted can no longer manage accounts", async () => {
  const [a, b, c] = [await makeUser("admin"), await makeUser("admin"), await makeUser("viewer")];
  await updateUser(db, a, b.id, { role: "viewer", isActive: true });
  await expect(updateUser(db, b, c.id, { role: "admin", isActive: true })).rejects.toThrow(PermissionDenied);
});

test("short password and duplicate email are refused", async () => {
  const admin = await makeUser("admin");
  await createUser(db, admin, input);
  await expect(createUser(db, admin, { ...input, email: "b@x.test", password: "a".repeat(11) })).rejects.toMatchObject({
    fields: { password: expect.any(String) },
  });
  await expect(createUser(db, admin, { ...input, email: " Ana@x.test " })).rejects.toMatchObject({
    fields: { email: expect.any(String) },
  });
  await expect(setPassword(db, admin, admin.id, "short")).rejects.toMatchObject({
    fields: { password: expect.any(String) },
  });
});

test("name and email are required", async () => {
  const admin = await makeUser("admin");
  await expect(createUser(db, admin, { ...input, name: "  ", email: "not-an-email" })).rejects.toMatchObject({
    fields: { name: expect.any(String), email: expect.any(String) },
  });
});

test("unknown users are not found", async () => {
  const admin = await makeUser("admin");
  const change = { role: "viewer", isActive: true } as const;
  await expect(updateUser(db, admin, "abc", change)).rejects.toThrow(NotFound);
  await expect(updateUser(db, admin, crypto.randomUUID(), change)).rejects.toThrow(NotFound);
  await expect(setPassword(db, admin, crypto.randomUUID(), NEW_PASSWORD)).rejects.toThrow(NotFound);
});

test("account changes are in history without passwords", async () => {
  const admin = await makeUser("admin");
  const id = await createUser(db, admin, input);
  await updateUser(db, admin, id, { role: "approver", isActive: true });
  await setPassword(db, admin, id, NEW_PASSWORD);
  await changeOwnPassword(db, { id, role: "approver" }, NEW_PASSWORD, "a third long password");

  const entries = await db.select().from(historyEntries).orderBy(historyEntries.seq);
  expect(entries.map((entry) => [entry.action, entry.actorId, entry.subjectUserId])).toEqual([
    ["create_user", admin.id, id],
    ["update_user", admin.id, id],
    ["reset_password", admin.id, id],
    ["change_password", id, id],
  ]);
  expect(entries[1].snapshot).toEqual({ role: "approver", isActive: true });
  for (const password of [PASSWORD, NEW_PASSWORD, "a third long password"])
    expect(JSON.stringify(entries)).not.toContain(password);
});

test("saving an account without a change adds no history", async () => {
  const admin = await makeUser("admin");
  const viewer = await makeUser("viewer");
  await updateUser(db, admin, viewer.id, { role: "viewer", isActive: true });
  expect(await db.select().from(historyEntries)).toEqual([]);
});

test("the list has every user by name, without password data", async () => {
  const admin = await makeUser("admin", "Zoe");
  await makeAccount("viewer");
  const list = await listUsers(db, admin);
  expect(list.map((user) => user.name)).toEqual(["Test viewer", "Zoe"]);
  expect(Object.keys(list[0]).sort()).toEqual(["createdAt", "email", "id", "isActive", "name", "role"]);
});
