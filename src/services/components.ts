import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { modelVersions, type ComponentFile } from "@/db/schema";
import { InvalidTransition, PermissionDenied, StaleEdit, ValidationFailed } from "@/domain/errors";
import { canManage, type Actor } from "@/domain/lifecycle";
import {
  MAX_COMPONENTS,
  componentListHash,
  withoutDuplicates,
  type Component,
} from "@/domain/vulnerabilities/component";
import { replaceComponents } from "./component-rows";
import { record } from "./history";
import { parseId } from "./input";
import { getVersion } from "./registry";

export type ComponentEdit = Readonly<{
  components: readonly Component[];
  /** The latest uploaded file, even if packages were added or removed since. */
  file: ComponentFile | null;
  expectedRevision: number;
}>;

/** Replaces the whole list. An empty one removes it. */
export async function saveComponents(db: Db, actor: Actor, versionId: string, input: ComponentEdit): Promise<void> {
  const id = parseId(versionId);
  const components = withoutDuplicates(input.components);
  if (components.length > MAX_COMPONENTS) {
    throw new ValidationFailed({ file: "A version can have at most 5,000 components." });
  }
  const hasList = components.length > 0;
  const componentFile = hasList ? input.file : null;
  await db.transaction(async (tx) => {
    await tx.select({ id: modelVersions.id }).from(modelVersions).where(eq(modelVersions.id, id)).for("no key update");
    const current = await getVersion(tx, id);
    if (!canManage(actor, current.model.ownerId)) throw new PermissionDenied();
    if (current.status !== "draft") throw new InvalidTransition("Only drafts can be edited.");
    if (current.revision !== input.expectedRevision) throw new StaleEdit();
    await tx
      .update(modelVersions)
      .set({
        revision: current.revision + 1,
        componentHash: hasList ? componentListHash(components) : null,
        componentCount: hasList ? components.length : null,
        componentFile,
        vulnerabilitiesCheckedAt: null,
      })
      .where(eq(modelVersions.id, id));
    await replaceComponents(tx, id, components);
    const entry = { actorId: actor.id, modelId: current.model.id, versionId: id };
    await record(tx, { ...entry, action: "edit", snapshot: { componentFile } });
  });
}
