"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db/client";
import { PermissionDenied, ValidationFailed } from "@/domain/errors";
import { shortText } from "@/domain/plain-text";
import type { ActionResult } from "@/lib/action-result";
import { runAsActor } from "@/lib/actor";
import { env } from "@/lib/env";
import { componentByHand } from "@/sbom/by-hand";
import { previewOf, type SbomPreview } from "@/sbom/preview";
import { MAX_FILE_BYTES, readSbom } from "@/sbom/read";
import { listComponents } from "@/services/component-rows";
import { saveComponents } from "@/services/components";
import { parseId, parseInput } from "@/services/input";
import { getVersion } from "@/services/registry";
import { canManage, type Actor } from "@/domain/lifecycle";

const MAX_FILE_NAME_LENGTH = 200;
const newPackage = z.object({ type: z.string(), name: z.string(), version: z.string(), expectedRevision: z.int() });
const removal = z.object({ key: z.string(), expectedRevision: z.int() });

/** Reading a large file takes a moment, so only those who can use the result may ask for it. */
async function readFile(actor: Actor, form: FormData) {
  if (!canManage(actor, actor.id)) throw new PermissionDenied();
  const file = form.get("file");
  // Without a choice, browsers send an empty file.
  if (!(file instanceof File) || file.size === 0) throw new ValidationFailed({ file: "Choose a file." });
  if (file.size > MAX_FILE_BYTES) throw new ValidationFailed({ file: "This file is larger than 5 MB." });
  const bytes = new Uint8Array(await file.arrayBuffer());
  return { name: file.name, bytes, content: readSbom(bytes, env().VULNERABILITY_PUBLIC_MIRRORS) };
}

export async function previewComponentsAction(form: FormData): Promise<ActionResult<SbomPreview>> {
  return runAsActor(async (actor) => {
    const { content } = await readFile(actor, form);
    return previewOf(content, env().VULNERABILITY_PRIVATE_PACKAGES);
  });
}

/** Reads the file again, so that the browser cannot change what the preview showed. */
export async function saveComponentsAction(versionId: string, form: FormData): Promise<ActionResult> {
  return runAsActor(async (actor) => {
    const { name, bytes, content } = await readFile(actor, form);
    if (content.components.length === 0) throw new ValidationFailed({ file: "This file contains no packages." });
    await saveComponents(getDb(), actor, versionId, {
      components: content.components,
      file: {
        name: shortText(name, MAX_FILE_NAME_LENGTH),
        sha256: createHash("sha256").update(bytes).digest("hex"),
        uploadedAt: new Date().toISOString(),
      },
      expectedRevision: parseInput(z.coerce.number().int(), form.get("expectedRevision")),
    });
    revalidatePath("/", "layout");
  });
}

export async function addComponentAction(versionId: string, input: unknown): Promise<ActionResult> {
  return runAsActor(async (actor) => {
    const { expectedRevision, ...entry } = parseInput(newPackage, input);
    const { componentFile: file } = await getVersion(getDb(), versionId);
    const components = [...(await listComponents(getDb(), versionId)), componentByHand(entry)];
    await saveComponents(getDb(), actor, versionId, { components, file, expectedRevision });
    revalidatePath("/", "layout");
  });
}

export async function removeComponentAction(versionId: string, input: unknown): Promise<ActionResult> {
  return runAsActor(async (actor) => {
    const { key, expectedRevision } = parseInput(removal, input);
    const id = parseId(versionId);
    const { componentFile: file } = await getVersion(getDb(), id);
    const components = (await listComponents(getDb(), id)).filter((component) => component.key !== key);
    await saveComponents(getDb(), actor, id, { components, file, expectedRevision });
    revalidatePath("/", "layout");
  });
}
