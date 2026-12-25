import { asc, eq, inArray, sql } from "drizzle-orm";
import type { DbOrTx, Tx } from "@/db/client";
import { versionComponents } from "@/db/schema";
import { componentKey, componentListHash, type Component, type SkipReason } from "@/domain/vulnerabilities/component";

/** PostgreSQL allows 65,535 values per statement. */
const ROWS_PER_INSERT = 1_000;

export type StoredComponent = Component &
  Readonly<{ key: string; checkedAt: Date | null; skipReason: SkipReason | null }>;

const componentColumns = {
  type: versionComponents.type,
  name: versionComponents.name,
  version: versionComponents.version,
  release: versionComponents.release,
  sourceName: versionComponents.sourceName,
  sourceVersion: versionComponents.sourceVersion,
  isInternal: versionComponents.isInternal,
};

export async function listComponents(db: DbOrTx, versionId: string): Promise<StoredComponent[]> {
  return db
    .select({
      ...componentColumns,
      key: versionComponents.key,
      checkedAt: versionComponents.checkedAt,
      skipReason: versionComponents.skipReason,
    })
    .from(versionComponents)
    .where(eq(versionComponents.versionId, versionId))
    .orderBy(asc(versionComponents.type), asc(versionComponents.name), asc(versionComponents.version), asc(versionComponents.key));
}

/** Calculated from the rows themselves, to compare it with the hash that the history protects. */
export async function storedListHash(db: DbOrTx, versionId: string): Promise<string | null> {
  const list = await listComponents(db, versionId);
  return list.length === 0 ? null : componentListHash(list);
}

/** Only contains versions that have components. */
export async function listHashes(db: DbOrTx, versionIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
  if (versionIds.length === 0) return new Map();
  const withList = await db
    .selectDistinct({ id: versionComponents.versionId })
    .from(versionComponents)
    .where(inArray(versionComponents.versionId, [...versionIds]));
  const hashes = new Map<string, string>();
  // One after the other, because all lists together could be too large for the memory.
  for (const { id } of withList) {
    const hash = await storedListHash(db, id);
    if (hash) hashes.set(id, hash);
  }
  return hashes;
}

export async function replaceComponents(tx: Tx, versionId: string, list: readonly Component[]): Promise<void> {
  await tx.delete(versionComponents).where(eq(versionComponents.versionId, versionId));
  for (let start = 0; start < list.length; start += ROWS_PER_INSERT) {
    const rows = list
      .slice(start, start + ROWS_PER_INSERT)
      .map(({ type, name, version, release, sourceName, sourceVersion, isInternal }) => {
        const component = { type, name, version, release, sourceName, sourceVersion, isInternal };
        return { ...component, versionId, key: componentKey(component) };
      });
    await tx.insert(versionComponents).values(rows);
  }
}

/** The copies have not been checked yet. */
export async function copyComponents(tx: Tx, fromId: string, toId: string): Promise<void> {
  await tx.execute(sql`
    INSERT INTO version_components
      (version_id, key, type, name, version, release, source_name, source_version, is_internal)
    SELECT ${toId}::uuid, key, type, name, version, release, source_name, source_version, is_internal
    FROM version_components WHERE version_id = ${fromId}::uuid`);
}
