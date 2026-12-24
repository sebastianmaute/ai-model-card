import { hashPassword, verifyPassword } from "better-auth/crypto";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { accounts, sessions, users } from "@/db/auth-schema";
import type { Db, Tx } from "@/db/client";
import { NotFound, PermissionDenied, ValidationFailed } from "@/domain/errors";
import { ROLES, type Actor, type Role } from "@/domain/lifecycle";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/lib/password-rules";
import { record } from "./history";
import { parseId, parseInput, violatedUniqueRule } from "./input";

const MAX_FAILED_PASSWORD_CHECKS = 5;
const PASSWORD_PROVIDER = "credential";

const password = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters.`)
  .max(MAX_PASSWORD_LENGTH, `Use at most ${MAX_PASSWORD_LENGTH} characters.`);

const newUser = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.")),
  name: z.string().trim().min(1, "Enter a name.").max(200, "Use at most 200 characters."),
  password,
  role: z.enum(ROLES, "Choose a role."),
});

const userChange = z.object({ role: z.enum(ROLES, "Choose a role."), isActive: z.boolean() });

export type NewUser = Readonly<z.input<typeof newUser>>;
export type UserRow = Readonly<{
  id: string;
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
  createdAt: Date;
}>;

function requireAdminRole(actor: Actor): void {
  if (actor.role !== "admin") throw new PermissionDenied();
}

/**
 * Locks the active admins, always in the same order, and returns their ids.
 * Two admins who act at the same time therefore see each other's changes.
 */
async function lockActiveAdmins(tx: Tx, actor: Actor): Promise<string[]> {
  const rows = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, "admin"), eq(users.isActive, true)))
    .orderBy(asc(users.id))
    .for("no key update");
  const ids = rows.map((row) => row.id);
  if (!ids.includes(actor.id)) throw new PermissionDenied();
  return ids;
}

const endSessions = (tx: Tx, userId: string) => tx.delete(sessions).where(eq(sessions.userId, userId));

/** Without an actor, this is for the command line only. */
export async function createUser(db: Db, actor: Actor | null, input: NewUser): Promise<string> {
  if (actor) requireAdminRole(actor);
  const user = parseInput(newUser, input);
  const passwordHash = await hashPassword(user.password);
  try {
    return await db.transaction(async (tx) => {
      if (actor) await lockActiveAdmins(tx, actor);
      const now = new Date();
      const [{ id }] = await tx
        .insert(users)
        .values({
          name: user.name,
          email: user.email,
          emailVerified: true,
          role: user.role,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: users.id });
      await tx.insert(accounts).values({
        accountId: id,
        providerId: PASSWORD_PROVIDER,
        userId: id,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      });
      await record(tx, {
        action: "create_user",
        actorId: actor?.id,
        subjectUserId: id,
        snapshot: { role: user.role, isActive: true },
      });
      return id;
    });
  } catch (error) {
    if (violatedUniqueRule(error)) {
      throw new ValidationFailed({ email: "A user with this email address already exists." });
    }
    throw error;
  }
}

export async function updateUser(
  db: Db,
  actor: Actor,
  userId: string,
  input: Readonly<{ role: Role; isActive: boolean }>,
): Promise<void> {
  requireAdminRole(actor);
  const id = parseId(userId);
  const change = parseInput(userChange, input);
  await db.transaction(async (tx) => {
    const admins = await lockActiveAdmins(tx, actor);
    const [user] = await tx.select().from(users).where(eq(users.id, id)).for("no key update");
    if (!user) throw new NotFound();
    if (user.role === change.role && user.isActive === change.isActive) return;

    const staysAdmin = change.role === "admin" && change.isActive;
    if (admins.length === 1 && admins[0] === id && !staysAdmin) {
      const field = change.role === "admin" ? "isActive" : "role";
      throw new ValidationFailed({ [field]: "This is the last active admin." });
    }
    await tx
      .update(users)
      .set({ ...change, updatedAt: new Date() })
      .where(eq(users.id, id));
    if (!change.isActive) await endSessions(tx, id);
    await record(tx, { action: "update_user", actorId: actor.id, subjectUserId: id, snapshot: change });
  });
}

/** Saves a new password, and ends all sessions that began with the old one. */
async function replacePassword(tx: Tx, userId: string, passwordHash: string): Promise<void> {
  const now = new Date();
  const changed = await tx
    .update(accounts)
    .set({ password: passwordHash, updatedAt: now })
    .where(and(eq(accounts.userId, userId), eq(accounts.providerId, PASSWORD_PROVIDER)))
    .returning({ id: accounts.id });
  if (changed.length === 0) throw new NotFound();
  await tx.update(users).set({ failedPasswordChecks: 0, updatedAt: now }).where(eq(users.id, userId));
  await endSessions(tx, userId);
}

export async function setPassword(db: Db, actor: Actor, userId: string, newPassword: string): Promise<void> {
  requireAdminRole(actor);
  const id = parseId(userId);
  const input = parseInput(z.object({ password }), { password: newPassword });
  const passwordHash = await hashPassword(input.password);
  await db.transaction(async (tx) => {
    await lockActiveAdmins(tx, actor);
    await replacePassword(tx, id, passwordHash);
    await record(tx, { action: "reset_password", actorId: actor.id, subjectUserId: id });
  });
}

export async function changeOwnPassword(
  db: Db,
  actor: Actor,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const input = parseInput(z.object({ currentPassword: z.string().max(MAX_PASSWORD_LENGTH), newPassword: password }), {
    currentPassword,
    newPassword,
  });
  const passwordHash = await hashPassword(input.newPassword);

  // A wrong password is returned, not thrown, because throwing would undo the count.
  const isChanged = await db.transaction(async (tx) => {
    const [user] = await tx
      .select({ failedChecks: users.failedPasswordChecks })
      .from(users)
      .where(eq(users.id, actor.id))
      .for("no key update");
    const [account] = await tx
      .select({ hash: accounts.password })
      .from(accounts)
      .where(and(eq(accounts.userId, actor.id), eq(accounts.providerId, PASSWORD_PROVIDER)));
    if (!user || !account?.hash) throw new NotFound();

    if (!(await verifyPassword({ hash: account.hash, password: input.currentPassword }))) {
      const failedChecks = user.failedChecks + 1;
      const isLimitReached = failedChecks >= MAX_FAILED_PASSWORD_CHECKS;
      await tx
        .update(users)
        .set({ failedPasswordChecks: isLimitReached ? 0 : failedChecks })
        .where(eq(users.id, actor.id));
      if (isLimitReached) await endSessions(tx, actor.id);
      return false;
    }
    await replacePassword(tx, actor.id, passwordHash);
    await record(tx, { action: "change_password", actorId: actor.id, subjectUserId: actor.id });
    return true;
  });
  if (!isChanged) throw new ValidationFailed({ currentPassword: "This is not your current password." });
}

export async function listUsers(db: Db, actor: Actor): Promise<UserRow[]> {
  requireAdminRole(actor);
  return db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      isActive: users.isActive,
      createdAt: users.createdAt,
    })
    .from(users)
    .orderBy(asc(users.name), asc(users.email));
}
