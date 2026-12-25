import { randomUUID } from "node:crypto";
import { users } from "@/db/auth-schema";
import { createDb, getDb } from "@/db/client";
import type { Actor, Role } from "@/domain/lifecycle";
import { findingsMark } from "@/domain/vulnerabilities/findings-mark";
import { createModel, getVersion, saveCard } from "@/services/registry";
import { createUser } from "@/services/users";
import { approve, submit } from "@/services/workflow";
import { FULL_CARD } from "../full-card";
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

/** An admin whose account is in the history, as in a real installation. */
export async function makeAdmin(name = "Test admin"): Promise<Actor> {
  const email = `${randomUUID()}@example.test`;
  const id = await createUser(db, null, { email, name, password: "long enough password", role: "admin" });
  return { id, role: "admin" };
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

export { FULL_CARD };

let modelNumber = 0;

/** Creates a model whose first version is a draft with a complete card. */
export async function makeDraft(owner: Actor): Promise<string> {
  modelNumber += 1;
  const { versionId } = await createModel(db, owner, {
    name: `Model ${modelNumber}`,
    origin: "in_house",
    provider: null,
    ownerId: owner.id,
    label: "1.0",
    risk: "low",
  });
  await saveCard(db, owner, versionId, { card: FULL_CARD, risk: "low", expectedRevision: 1 });
  return versionId;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const day = (offset: number) => new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);

export async function submitDraft(owner: Actor, versionId: string): Promise<void> {
  await submit(db, owner, versionId, { expectedRevision: (await getVersion(db, versionId)).revision });
}

/** A version that went through the whole process, valid for 30 days. */
export async function makeApproved(): Promise<{ owner: Actor; approver: Actor; versionId: string }> {
  const owner = await makeUser("model_owner");
  const approver = await makeUser("approver");
  const versionId = await makeDraft(owner);
  await submitDraft(owner, versionId);
  const { revision } = await getVersion(db, versionId);
  await approve(db, approver, versionId, {
    expiresOn: day(30),
    conditions: "internal only",
    today: day(0),
    expectedRevision: revision,
    seenFindings: findingsMark([]),
  });
  return { owner, approver, versionId };
}
