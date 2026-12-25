"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import type { ActionResult } from "@/lib/action-result";
import { runAsActor } from "@/lib/actor";
import { takeOver, type TakeOverInput } from "@/services/finding-takeover";
import {
  addFinding,
  answerFindings,
  decideOnAnswers,
  type AnswerInput,
  type DecisionInput,
  type NewFinding,
} from "@/services/findings";

// The services check every input, because anyone who is signed in can call an action directly.

export async function answerFindingsAction(versionId: string, input: AnswerInput): Promise<ActionResult> {
  return runAsActor(async (actor) => {
    await answerFindings(getDb(), actor, versionId, input);
    revalidatePath("/", "layout");
  });
}

export async function decideOnAnswersAction(versionId: string, input: DecisionInput): Promise<ActionResult> {
  return runAsActor(async (actor) => {
    await decideOnAnswers(getDb(), actor, versionId, input);
    revalidatePath("/", "layout");
  });
}

export async function addFindingAction(versionId: string, input: NewFinding): Promise<ActionResult> {
  return runAsActor(async (actor) => {
    await addFinding(getDb(), actor, versionId, input);
    revalidatePath("/", "layout");
  });
}

export async function takeOverAction(versionId: string, input: TakeOverInput): Promise<ActionResult> {
  return runAsActor(async (actor) => {
    await takeOver(getDb(), actor, versionId, input);
    revalidatePath("/", "layout");
  });
}
