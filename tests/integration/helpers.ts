import { randomUUID } from "node:crypto";
import { users } from "@/db/auth-schema";
import { createDb, getDb } from "@/db/client";
import type { Actor, Role } from "@/domain/lifecycle";
import { requireSetting } from "./databases";

/** The app's own connection, with the app account's limited rights. */
export const db = getDb();

const owner = createDb(requireSetting("DATABASE_OWNER_URL"));
export const ownerDb = owner.db;
export const ownerPool = owner.pool;

/** Adds a user without a password. Use `createUser` for tests about signing in. */
export async function makeUser(role: Role, name = `Test ${role}`): Promise<Actor> {
  const id = randomUUID();
  const now = new Date();
  await db.insert(users).values({
    id,
    name,
    email: `${id}@example.test`,
    emailVerified: true,
    role,
    createdAt: now,
    updatedAt: now,
  });
  return { id, role };
}

/** The PostgreSQL error code a query fails with. Codes do not depend on the server's language. */
export async function failureCode(query: PromiseLike<unknown>): Promise<string | undefined> {
  try {
    await query;
  } catch (error) {
    return databaseError(error).code;
  }
  throw new Error("expected the database to refuse this");
}

export function databaseError(error: unknown): { code?: string; message: string } {
  const cause = (error as { cause?: unknown }).cause;
  return (cause ?? error) as { code?: string; message: string };
}
