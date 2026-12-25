import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { users } from "@/db/auth-schema";
import type { Db, DbOrTx, Tx } from "@/db/client";
import { historyEntries, type SettingsSnapshot } from "@/db/schema";
import { canonicalJson } from "@/domain/chain";
import { PermissionDenied, ValidationFailed } from "@/domain/errors";
import type { Actor } from "@/domain/lifecycle";
import type { Env } from "@/lib/env";
import { record } from "./history";
import { SETTINGS_LOCK } from "./locks";

export const SETTINGS_HISTORY_LIMIT = 100;

export type AppSettings = SettingsSnapshot["settings"];
/** The same settings in `.env`. Each one that is set there wins. */
export type ServerSettings = Pick<Env, "TIMESTAMP_URL" | "TIMESTAMP_CERTIFICATES" | "EVIDENCE_CERTIFICATE_FILE">;
/** `settings` is null if the entry is damaged. */
export type SettingsHistoryRow = Readonly<{ id: string; at: Date; actorName: string | null; settings: AppSettings | null }>;

export const NO_SETTINGS: AppSettings = { timestampUrl: null, trustedSigners: null, certificates: [] };

const isSettingsEntry = eq(historyEntries.action, "change_settings");

const snapshotShape = z.object({
  settings: z.object({
    timestampUrl: z.url({ protocol: /^https?$/ }).nullable(),
    trustedSigners: z
      .array(z.object({ fingerprint: z.string(), signer: z.string(), issuer: z.string(), expires: z.iso.datetime() }))
      .nullable(),
    certificates: z.array(z.string()),
  }),
});

/** Null if someone changed the entry past the app, so that it is no longer usable. */
export const readSettings = (snapshot: unknown): AppSettings | null => snapshotShape.safeParse(snapshot).data?.settings ?? null;

/** Damaged settings must not break pages, and must never count as "any signer". */
const settingsOf = (snapshot: unknown): AppSettings => readSettings(snapshot) ?? { ...NO_SETTINGS, trustedSigners: [] };

/** What admins chose in the app. The newest history entry about settings is the setting itself. */
export async function storedSettings(db: DbOrTx): Promise<AppSettings> {
  const [newest] = await db
    .select({ snapshot: historyEntries.snapshot })
    .from(historyEntries)
    .where(isSettingsEntry)
    .orderBy(desc(historyEntries.seq))
    .limit(1);
  return newest ? settingsOf(newest.snapshot) : NO_SETTINGS;
}

export type Sourced<T> = Readonly<{ value: T; isFromServer: boolean }>;
export type EffectiveSettings = Readonly<{
  timestampUrl: Sourced<string | null>;
  /** Fingerprints of the only certificates that timestamps may have, or `null` if any may. */
  signers: Sourced<readonly string[] | null>;
  /** Empty if they are in a file on the server, which the caller then has to read. */
  certificates: Sourced<readonly string[]>;
}>;

/** What is in force: each value from `.env`, or else the one from the app. Nothing else may read these settings. */
export async function effectiveSettings(db: DbOrTx, server: ServerSettings): Promise<EffectiveSettings> {
  const { TIMESTAMP_URL: url, TIMESTAMP_CERTIFICATES: signers, EVIDENCE_CERTIFICATE_FILE: file } = server;
  const stored = await storedSettings(db);
  const from = <T>(isFromServer: boolean, fromServer: T, fromApp: T): Sourced<T> => ({
    value: isFromServer ? fromServer : fromApp,
    isFromServer,
  });
  return {
    timestampUrl: from<string | null>(url !== "", url, stored.timestampUrl),
    signers: from<readonly string[] | null>(
      signers.length > 0,
      signers,
      stored.trustedSigners?.map(({ fingerprint }) => fingerprint) ?? null,
    ),
    certificates: from<readonly string[]>(file !== "", [], stored.certificates),
  };
}

export function requireAdmin(actor: Actor): void {
  if (actor.role !== "admin") throw new PermissionDenied();
}

export function refuseIfOnServer(isOnServer: boolean): void {
  if (isOnServer) throw new ValidationFailed({}, "This is set on the server.");
}

/** Keeps the account as it is until the change is saved. */
async function lockAdmin(tx: Tx, { id }: Actor): Promise<void> {
  const [admin] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, id), eq(users.role, "admin"), eq(users.isActive, true)))
    .for("no key update");
  if (!admin) throw new PermissionDenied();
}

/** Changes happen one after the other, and each starts with the result of the one before. */
export async function changeSettings(
  db: Db,
  actor: Actor,
  change: (current: AppSettings) => AppSettings,
): Promise<void> {
  requireAdmin(actor);
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${SETTINGS_LOCK})`);
    await lockAdmin(tx, actor);
    const current = await storedSettings(tx);
    const settings = change(current);
    if (canonicalJson(settings) === canonicalJson(current)) return;
    await record(tx, { action: "change_settings", actorId: actor.id, snapshot: { settings } });
  });
}

/** The latest changes, newest first. */
export async function settingsHistory(db: Db, actor: Actor): Promise<SettingsHistoryRow[]> {
  if (actor.role !== "admin" && actor.role !== "approver") throw new PermissionDenied();
  const rows = await db
    .select({ id: historyEntries.id, at: historyEntries.at, actorName: users.name, snapshot: historyEntries.snapshot })
    .from(historyEntries)
    .leftJoin(users, eq(users.id, historyEntries.actorId))
    .where(isSettingsEntry)
    .orderBy(desc(historyEntries.seq))
    .limit(SETTINGS_HISTORY_LIMIT);
  return rows.map(({ snapshot, ...row }) => ({ ...row, settings: readSettings(snapshot) }));
}
