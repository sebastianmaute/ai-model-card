import { and, asc, count, desc, eq, exists, gte, ilike, inArray, isNotNull, lt, max, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { users } from "@/db/auth-schema";
import type { Db } from "@/db/client";
import {
  findings,
  historyEntries,
  models,
  modelVersions,
  type EntrySnapshot,
  type HistoryAction,
} from "@/db/schema";
import { visibleName } from "@/domain/plain-text";
import { NotFound, PermissionDenied } from "@/domain/errors";
import { WORK_ACTIONS, can, effectiveStatus, type Actor, type Origin, type Risk, type Status } from "@/domain/lifecycle";
import type { FindingsFilter, RegistryFilter } from "@/domain/registry-filter";
import type { VulnerabilitySummary } from "@/domain/vulnerabilities/summary";
import { summariesFor, type SummaryOptions } from "./finding-queries";
import { isCurrent, isSeriousInSql } from "./finding-rows";
import { parseId } from "./input";

export const PAGE_SIZE = 50;
export const HISTORY_PAGE_SIZE = 100;
export const ACCOUNT_HISTORY_LIMIT = 200;

export type RegistryRow = Readonly<{
  modelId: string;
  versionId: string;
  name: string;
  label: string;
  ownerName: string;
  provider: string | null;
  risk: Risk;
  origin: Origin;
  status: Status;
  expiresOn: string | null;
  conditions: string | null;
  vulnerabilities: VulnerabilitySummary;
}>;

export type ModelDetail = Readonly<{
  id: string;
  name: string;
  origin: Origin;
  provider: string | null;
  ownerId: string;
  ownerName: string;
  versions: readonly RegistryRow[];
}>;

export type HistoryRow = Readonly<{
  id: string;
  action: HistoryAction;
  /** Empty for changes made on the command line. */
  actorName: string | null;
  at: Date;
  reason: string | null;
  conditions: string | null;
  snapshot: EntrySnapshot | null;
}>;
export type AccountHistoryRow = HistoryRow & Readonly<{ subjectName: string }>;

const rowColumns = {
  modelId: models.id,
  versionId: modelVersions.id,
  name: models.name,
  label: modelVersions.label,
  ownerName: users.name,
  provider: models.provider,
  risk: modelVersions.risk,
  origin: models.origin,
  status: modelVersions.status,
  expiresOn: modelVersions.expiresOn,
  conditions: modelVersions.conditions,
};

/** The same rule as `effectiveStatus`, in SQL, so that totals and pages are right. */
function hasStatus(status: Status | "all", today: string): SQL | undefined {
  if (status === "all") return undefined;
  if (status === "expired") return and(eq(modelVersions.status, "approved"), lt(modelVersions.expiresOn, today));
  if (status === "approved") return and(eq(modelVersions.status, "approved"), gte(modelVersions.expiresOn, today));
  return eq(modelVersions.status, status);
}

function containsText(text: string): SQL | undefined {
  const wanted = text.trim();
  if (wanted === "") return undefined;
  const pattern = `%${wanted.replace(/[\\%_]/g, "\\$&")}%`;
  return or(ilike(models.name, pattern), ilike(users.name, pattern), ilike(models.provider, pattern));
}

function hasFindings(db: Db, wanted: FindingsFilter | null): SQL | undefined {
  if (wanted === null) return undefined;
  const isWanted =
    wanted === "affected"
      ? eq(findings.status, "affected")
      : // Answers that wait for confirmation do not count yet.
        or(eq(findings.status, "waiting"), and(eq(findings.status, "open"), isSeriousInSql));
  return exists(
    db
      .select({ found: sql`1` })
      .from(findings)
      .where(and(eq(findings.versionId, modelVersions.id), isWanted, isCurrent(db))),
  );
}

/** Adds what is known about vulnerabilities, with the same number of queries for any number of rows. */
async function withVulnerabilities<T extends { versionId: string }>(
  db: Db,
  rows: readonly T[],
  options: SummaryOptions,
): Promise<(T & Pick<RegistryRow, "vulnerabilities">)[]> {
  const summaries = await summariesFor(db, rows.map(({ versionId }) => versionId), options);
  return rows.flatMap((row) => {
    const vulnerabilities = summaries.get(row.versionId);
    return vulnerabilities ? [{ ...row, vulnerabilities }] : [];
  });
}

export async function search(
  db: Db,
  filter: RegistryFilter,
  today: string,
  options: SummaryOptions,
): Promise<{ rows: RegistryRow[]; total: number }> {
  const matches = and(
    containsText(filter.text),
    hasStatus(filter.status, today),
    filter.risk ? eq(modelVersions.risk, filter.risk) : undefined,
    filter.origin ? eq(models.origin, filter.origin) : undefined,
    hasFindings(db, filter.findings),
  );
  const [rows, [{ total }]] = await Promise.all([
    db
      .select(rowColumns)
      .from(modelVersions)
      .innerJoin(models, eq(models.id, modelVersions.modelId))
      .innerJoin(users, eq(users.id, models.ownerId))
      .where(matches)
      .orderBy(asc(sql`lower(${models.name})`), desc(modelVersions.createdAt), asc(modelVersions.id))
      .limit(PAGE_SIZE)
      .offset((filter.page - 1) * PAGE_SIZE),
    db
      .select({ total: count() })
      .from(modelVersions)
      .innerJoin(models, eq(models.id, modelVersions.modelId))
      .innerJoin(users, eq(users.id, models.ownerId))
      .where(matches),
  ]);
  const current = rows.map((row) => ({ ...row, status: effectiveStatus(row.status, row.expiresOn, today) }));
  return { rows: await withVulnerabilities(db, current, options), total };
}

/** Versions waiting for a decision, the longest waiting first. */
export async function reviewQueue(
  db: Db,
  actor: Actor,
  options: SummaryOptions,
): Promise<(RegistryRow & { canDecide: boolean })[]> {
  if (actor.role !== "approver" && actor.role !== "admin") throw new PermissionDenied();
  const submissions = db
    .select({ versionId: historyEntries.versionId, seq: max(historyEntries.seq).as("submission_seq") })
    .from(historyEntries)
    .where(eq(historyEntries.action, "submit"))
    .groupBy(historyEntries.versionId)
    .as("submissions");
  const rows = await db
    .select({ row: rowColumns, ownerId: models.ownerId, submitterId: modelVersions.submitterId })
    .from(modelVersions)
    .innerJoin(models, eq(models.id, modelVersions.modelId))
    .innerJoin(users, eq(users.id, models.ownerId))
    .leftJoin(submissions, eq(submissions.versionId, modelVersions.id))
    .where(eq(modelVersions.status, "in_review"))
    .orderBy(asc(submissions.seq));

  const ownEdits = await db
    .selectDistinct({ versionId: historyEntries.versionId })
    .from(historyEntries)
    .innerJoin(modelVersions, eq(modelVersions.id, historyEntries.versionId))
    .where(
      and(
        eq(modelVersions.status, "in_review"),
        eq(historyEntries.actorId, actor.id),
        inArray(historyEntries.action, [...WORK_ACTIONS]),
      ),
    );
  const editedByActor = new Set(ownEdits.map((edit) => edit.versionId));

  const queue = rows.map(({ row, ownerId, submitterId }) => {
    const editorIds = new Set(editedByActor.has(row.versionId) ? [actor.id] : []);
    return { ...row, canDecide: can("approve", actor, { status: row.status, ownerId, submitterId, editorIds }) };
  });
  return withVulnerabilities(db, queue, options);
}

export async function getModel(
  db: Db,
  modelId: string,
  today: string,
  options: SummaryOptions,
): Promise<ModelDetail> {
  const rows = await db
    .select({ row: rowColumns, ownerId: models.ownerId })
    .from(modelVersions)
    .innerJoin(models, eq(models.id, modelVersions.modelId))
    .innerJoin(users, eq(users.id, models.ownerId))
    .where(eq(models.id, parseId(modelId)))
    .orderBy(desc(modelVersions.createdAt));
  // Every model has at least one version, because both are created together.
  if (rows.length === 0) throw new NotFound();
  const { row, ownerId } = rows[0];
  const versions = rows.map((version) => ({
    ...version.row,
    status: effectiveStatus(version.row.status, version.row.expiresOn, today),
  }));
  return {
    id: row.modelId,
    name: row.name,
    origin: row.origin,
    provider: row.provider,
    ownerId,
    ownerName: row.ownerName,
    versions: await withVulnerabilities(db, versions, options),
  };
}

export async function modelName(db: Db, modelId: string): Promise<string> {
  const [model] = await db.select({ name: models.name }).from(models).where(eq(models.id, parseId(modelId)));
  if (!model) throw new NotFound();
  return model.name;
}

/** The people a new model can be assigned to. Those with the same name are shown with their email address. */
export async function eligibleOwners(db: Db): Promise<{ id: string; name: string }[]> {
  const people = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(and(eq(users.isActive, true), inArray(users.role, ["model_owner", "admin"])))
    .orderBy(asc(users.name), asc(users.id));
  const byName = Map.groupBy(people, ({ name }) => visibleName(name).toLowerCase());
  return people.map(({ id, name, email }) => ({
    id,
    name: byName.get(visibleName(name).toLowerCase())?.length === 1 ? name : `${name} (${email})`,
  }));
}

const actors = alias(users, "actors");
const subjects = alias(users, "subjects");
const historyColumns = {
  id: historyEntries.id,
  action: historyEntries.action,
  actorName: actors.name,
  at: historyEntries.at,
  reason: historyEntries.reason,
  conditions: historyEntries.conditions,
  snapshot: historyEntries.snapshot,
};

export async function countHistory(db: Db, versionId: string): Promise<number> {
  const isAbout = eq(historyEntries.versionId, parseId(versionId));
  const [{ total }] = await db.select({ total: count() }).from(historyEntries).where(isAbout);
  return total;
}

/** One page of the history, newest first. */
export async function versionHistory(db: Db, versionId: string, page = 1): Promise<HistoryRow[]> {
  return db
    .select(historyColumns)
    .from(historyEntries)
    .leftJoin(actors, eq(actors.id, historyEntries.actorId))
    .where(eq(historyEntries.versionId, parseId(versionId)))
    .orderBy(desc(historyEntries.seq))
    .limit(HISTORY_PAGE_SIZE)
    .offset((page - 1) * HISTORY_PAGE_SIZE);
}

/** The latest changes to accounts. Older ones stay in the database. */
export async function accountHistory(db: Db, actor: Actor): Promise<AccountHistoryRow[]> {
  if (actor.role !== "admin") throw new PermissionDenied();
  return db
    .select({ ...historyColumns, subjectName: subjects.name })
    .from(historyEntries)
    .innerJoin(subjects, eq(subjects.id, historyEntries.subjectUserId))
    .leftJoin(actors, eq(actors.id, historyEntries.actorId))
    .where(isNotNull(historyEntries.subjectUserId))
    .orderBy(desc(historyEntries.seq))
    .limit(ACCOUNT_HISTORY_LIMIT);
}
