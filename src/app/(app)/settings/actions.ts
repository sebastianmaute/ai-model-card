"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db/client";
import type { TrustedSigner } from "@/db/schema";
import { ValidationFailed } from "@/domain/errors";
import type { ActionResult } from "@/lib/action-result";
import { runAsActor } from "@/lib/actor";
import { env } from "@/lib/env";
import { evidenceKey } from "@/lib/evidence-key";
import { removeCertificate, saveCertificate } from "@/services/certificate-settings";
import { parseInput } from "@/services/input";
import { requireAdmin } from "@/services/settings";
import { removeSigner, switchProviderOff, testProvider, trustProvider, trustStoredSigner } from "@/services/timestamp-settings";

// The services check every value again, because anyone can call an action directly.

const PAGE = "/settings";
const upload = z.object({ file: z.string("Choose a file.") });

export async function testProviderAction(url: string): Promise<ActionResult<TrustedSigner>> {
  return runAsActor(async (actor) => testProvider(actor, url));
}

export async function trustProviderAction(input: Readonly<{ url: string; fingerprint: string }>): Promise<ActionResult> {
  return runAsActor(async (actor) => {
    await trustProvider(getDb(), actor, input, env());
    revalidatePath(PAGE);
  });
}

export async function trustStoredSignerAction(fingerprint: string): Promise<ActionResult> {
  return runAsActor(async (actor) => {
    await trustStoredSigner(getDb(), actor, fingerprint, env());
    revalidatePath(PAGE);
  });
}

export async function switchProviderOffAction(): Promise<ActionResult> {
  return runAsActor(async (actor) => {
    await switchProviderOff(getDb(), actor, env());
    revalidatePath(PAGE);
  });
}

export async function removeSignerAction(fingerprint: string): Promise<ActionResult> {
  return runAsActor(async (actor) => {
    await removeSigner(getDb(), actor, fingerprint, env());
    revalidatePath(PAGE);
  });
}

export async function saveCertificateAction(text: string): Promise<ActionResult> {
  return runAsActor(async (actor) => {
    requireAdmin(actor);
    const { file } = parseInput(upload, { file: text });
    const key = evidenceKey();
    if (key === null) throw new ValidationFailed({ file: "This server has no signing key yet." });
    await saveCertificate(getDb(), actor, file, key, env());
    revalidatePath(PAGE);
  });
}

export async function removeCertificateAction(): Promise<ActionResult> {
  return runAsActor(async (actor) => {
    await removeCertificate(getDb(), actor, env());
    revalidatePath(PAGE);
  });
}
