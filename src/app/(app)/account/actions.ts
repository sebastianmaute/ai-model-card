"use server";

import { getDb } from "@/db/client";
import type { ActionResult } from "@/lib/action-result";
import { runAsActor } from "@/lib/actor";
import { changeOwnPassword } from "@/services/users";

export async function changeOwnPasswordAction(currentPassword: string, newPassword: string): Promise<ActionResult> {
  return runAsActor(async (actor) => changeOwnPassword(getDb(), actor, currentPassword, newPassword));
}
