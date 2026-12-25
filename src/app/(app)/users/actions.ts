"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import type { Role } from "@/domain/lifecycle";
import type { ActionResult } from "@/lib/action-result";
import { runAsActor } from "@/lib/actor";
import { createUser, setPassword, updateUser, type NewUser } from "@/services/users";

// The services check every value again, because anyone can call an action directly.

export async function createUserAction(input: NewUser): Promise<ActionResult> {
  return runAsActor(async (actor) => {
    await createUser(getDb(), actor, input);
    revalidatePath("/users");
  });
}

export async function updateUserAction(
  userId: string,
  input: Readonly<{ role: Role; isActive: boolean }>,
): Promise<ActionResult> {
  return runAsActor(async (actor) => {
    await updateUser(getDb(), actor, userId, input);
    revalidatePath("/users");
  });
}

export async function setPasswordAction(userId: string, password: string): Promise<ActionResult> {
  return runAsActor(async (actor) => {
    await setPassword(getDb(), actor, userId, password);
    revalidatePath("/users");
  });
}
