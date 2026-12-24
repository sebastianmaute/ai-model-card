"use server";

import { getDb } from "@/db/client";
import { runAction, type ActionResult } from "@/lib/action-result";
import { requireActor } from "@/lib/actor";
import { changeOwnPassword } from "@/services/users";

export async function changeOwnPasswordAction(currentPassword: string, newPassword: string): Promise<ActionResult> {
  const actor = await requireActor();
  return runAction(() => changeOwnPassword(getDb(), actor, currentPassword, newPassword));
}
