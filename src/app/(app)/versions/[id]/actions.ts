"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db/client";
import type { Card } from "@/domain/card";
import type { Risk } from "@/domain/lifecycle";
import { runAction, type ActionResult } from "@/lib/action-result";
import { requireActor } from "@/lib/actor";
import { todayUtc } from "@/lib/dates";
import { parseInput } from "@/services/input";
import { createModel, createVersion, saveCard, type NewModel } from "@/services/registry";
import { approve, reject, reopen, retire, submit, withdraw } from "@/services/workflow";

const expectedRevision = z.int();

const transition = z.discriminatedUnion("action", [
  z.object({ action: z.literal("submit"), expectedRevision }),
  z.object({ action: z.literal("withdraw") }),
  z.object({ action: z.literal("reopen") }),
  z.object({
    action: z.literal("approve"),
    expectedRevision,
    expiresOn: z.string(),
    conditions: z.string().nullable(),
  }),
  z.object({ action: z.literal("reject"), expectedRevision, reason: z.string() }),
  z.object({ action: z.literal("retire"), reason: z.string() }),
]);

export type TransitionInput = z.input<typeof transition>;

export async function createModelAction(input: NewModel): Promise<ActionResult> {
  const actor = await requireActor();
  return runAction(async () => {
    const { versionId } = await createModel(getDb(), actor, input);
    redirect(`/versions/${versionId}`);
  });
}

export async function createVersionAction(modelId: string, label: string): Promise<ActionResult> {
  const actor = await requireActor();
  return runAction(async () => {
    const versionId = await createVersion(getDb(), actor, modelId, label);
    redirect(`/versions/${versionId}`);
  });
}

export async function saveCardAction(
  versionId: string,
  input: Readonly<{ card: Card; risk: Risk; expectedRevision: number }>,
): Promise<ActionResult> {
  const actor = await requireActor();
  return runAction(async () => {
    await saveCard(getDb(), actor, versionId, input);
    revalidatePath("/", "layout");
  });
}

/** `input` can be anything, because anyone who is signed in can call an action directly. */
export async function transitionAction(versionId: string, input: unknown): Promise<ActionResult> {
  const actor = await requireActor();
  return runAction(async () => {
    const db = getDb();
    const request = parseInput(transition, input);
    switch (request.action) {
      case "submit":
        await submit(db, actor, versionId, request);
        break;
      case "withdraw":
        await withdraw(db, actor, versionId);
        break;
      case "reopen":
        await reopen(db, actor, versionId);
        break;
      case "approve":
        await approve(db, actor, versionId, { ...request, today: todayUtc() });
        break;
      case "reject":
        await reject(db, actor, versionId, request);
        break;
      case "retire":
        await retire(db, actor, versionId, request);
        break;
    }
    revalidatePath("/", "layout");
  });
}
