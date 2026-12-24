import { randomUUID } from "node:crypto";
import { users } from "@/db/auth-schema";
import { createDb, getDb } from "@/db/client";
import type { Card } from "@/domain/card";
import type { Actor, Role } from "@/domain/lifecycle";
import { createModel, saveCard } from "@/services/registry";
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

export const FULL_CARD: Card = {
  purpose: "Sorts incoming mail.",
  outOfScope: "Decisions about people.",
  trainingData: "Internal mail from 2025.",
  evaluation: "F1 of 0.92 on held-out mail.",
  limitations: "English and German only.",
  risks: "Misrouted mail; a person reviews samples.",
  contacts: "ml-team@example.test",
};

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
