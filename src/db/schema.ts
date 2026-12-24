import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { Card } from "@/domain/card";
import type { Details } from "@/domain/details";
import { SKIP_REASONS } from "@/domain/vulnerabilities/component";
import { ORIGINS, RISKS, STORED_STATUSES, type Action, type Origin, type Risk, type Role } from "@/domain/lifecycle";
import { users } from "./auth-schema";
import { oneOf, time } from "./columns";

/** What a version said when it was submitted or decided on. */
export type CardSnapshot = Card &
  Details &
  Readonly<{
    risk: Risk;
    label: string;
    model: Readonly<{ name: string; origin: Origin; provider: string | null; ownerId: string }>;
    /** Only if there is a component list, so that older snapshots stay the same. */
    components?: Readonly<{ hash: string; count: number }>;
    /** Only in approvals. */
    approval?: Readonly<{ expiresOn: string; approvedAt: string; approverName: string }>;
  }>;
/** The file that a component list was read from. The file itself is not stored. */
export type ComponentFile = Readonly<{ name: string; sha256: string; uploadedAt: string }>;
/** What an account looked like after a change. Never contains a password. */
export type AccountSnapshot = Readonly<{ role: Role; isActive: boolean }>;

export type HistoryAction =
  | Action
  | "create"
  | "edit"
  | "export_evidence"
  | "create_user"
  | "update_user"
  | "reset_password"
  | "change_password";

export const ANCHOR_METHODS = ["rfc3161", "opentimestamps"] as const;
export type AnchorMethod = (typeof ANCHOR_METHODS)[number];

export const models = pgTable(
  "models",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id),
    origin: text("origin", { enum: ORIGINS }).notNull(),
    provider: text("provider"),
  },
  (t) => [
    uniqueIndex("models_name_unique").on(sql`lower(${t.name})`),
    index("models_owner").on(t.ownerId),
    check("models_origin_known", oneOf(t.origin, ORIGINS)),
  ],
);

export const modelVersions = pgTable(
  "model_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    modelId: uuid("model_id")
      .notNull()
      .references(() => models.id),
    label: text("label").notNull(),
    risk: text("risk", { enum: RISKS }).notNull(),
    status: text("status", { enum: STORED_STATUSES }).notNull(),
    purpose: text("purpose").notNull().default(""),
    outOfScope: text("out_of_scope").notNull().default(""),
    trainingData: text("training_data").notNull().default(""),
    evaluation: text("evaluation").notNull().default(""),
    limitations: text("limitations").notNull().default(""),
    risks: text("risks").notNull().default(""),
    contacts: text("contacts").notNull().default(""),
    license: text("license").notNull().default(""),
    baseModel: text("base_model").notNull().default(""),
    datasets: text("datasets").notNull().default(""),
    downloadUrl: text("download_url").notNull().default(""),
    sha256: text("sha256").notNull().default(""),
    logLocation: text("log_location").notNull().default(""),
    logRetentionMonths: integer("log_retention_months"),
    /** Counts up with every edit, so that outdated pages can be refused. */
    revision: integer("revision").notNull().default(1),
    submitterId: uuid("submitter_id").references(() => users.id),
    approverId: uuid("approver_id").references(() => users.id),
    approvedAt: time("approved_at"),
    expiresOn: date("expires_on", { mode: "string" }),
    conditions: text("conditions"),
    /** Both empty if there is no component list. */
    componentHash: text("component_hash"),
    componentCount: integer("component_count"),
    componentFile: jsonb("component_file").$type<ComponentFile>(),
    /** The last time a source answered. */
    vulnerabilitiesCheckedAt: time("vulnerabilities_checked_at"),
    createdAt: time("created_at").notNull(),
  },
  (t) => [
    unique("model_versions_label_unique").on(t.modelId, t.label),
    index("model_versions_status").on(t.status),
    check("model_versions_risk_known", oneOf(t.risk, RISKS)),
    check("model_versions_status_known", oneOf(t.status, STORED_STATUSES)),
    check(
      "model_versions_approval_complete",
      sql`${t.status} <> 'approved' OR (${t.expiresOn} IS NOT NULL AND ${t.approverId} IS NOT NULL AND ${t.approvedAt} IS NOT NULL)`,
    ),
  ],
);

/** The software that a version runs with. */
export const versionComponents = pgTable(
  "version_components",
  {
    versionId: uuid("version_id")
      .notNull()
      .references(() => modelVersions.id),
    key: text("key").notNull(),
    type: text("type").notNull(),
    name: text("name").notNull(),
    version: text("version").notNull(),
    release: text("release"),
    sourceName: text("source_name"),
    sourceVersion: text("source_version"),
    isInternal: boolean("is_internal").notNull(),
    /** Set by the last check. Both are empty before the first one. */
    checkedAt: time("checked_at"),
    skipReason: text("skip_reason", { enum: SKIP_REASONS }),
  },
  (t) => [
    primaryKey({ columns: [t.versionId, t.key] }),
    check("version_components_skip_reason_known", oneOf(t.skipReason, SKIP_REASONS)),
  ],
);

/** Entries can only be added: see the triggers and rights in the migrations. */
export const historyEntries = pgTable(
  "history_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Counts up without gaps, so that a removed entry is noticed. */
    seq: bigint("seq", { mode: "number" }).notNull(),
    modelId: uuid("model_id").references(() => models.id),
    versionId: uuid("version_id").references(() => modelVersions.id),
    subjectUserId: uuid("subject_user_id").references(() => users.id),
    /** Empty only for changes made on the command line. */
    actorId: uuid("actor_id").references(() => users.id),
    action: text("action").$type<HistoryAction>().notNull(),
    at: time("at").notNull(),
    reason: text("reason"),
    conditions: text("conditions"),
    snapshot: jsonb("snapshot").$type<CardSnapshot | AccountSnapshot>(),
    /** The hash of the entry before. Unique, so that the chain cannot fork. */
    prevHash: text("prev_hash").notNull(),
    hash: text("hash").notNull(),
  },
  (t) => [
    uniqueIndex("history_entries_seq").on(t.seq),
    uniqueIndex("history_entries_prev_hash").on(t.prevHash),
    index("history_entries_version").on(t.versionId),
    index("history_entries_subject_user").on(t.subjectUserId),
    check("history_entries_has_subject", sql`${t.modelId} IS NOT NULL OR ${t.subjectUserId} IS NOT NULL`),
  ],
);

/** Proofs from outside that a history entry existed. Entries can only be added, like the history itself. */
export const historyAnchors = pgTable(
  "history_anchors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seq: bigint("seq", { mode: "number" }).notNull(),
    /** The hash that was proven. Differs from the entry's hash if the history was rewritten. */
    hash: text("hash").notNull(),
    method: text("method", { enum: ANCHOR_METHODS }).notNull(),
    provider: text("provider").notNull(),
    /** The standard `.tsr` or `.ots` file as Base64. */
    proof: text("proof").notNull(),
    createdAt: time("created_at").notNull(),
  },
  (t) => [
    index("history_anchors_seq").on(t.seq),
    index("history_anchors_hash").on(t.hash),
    check("history_anchors_method_known", oneOf(t.method, ANCHOR_METHODS)),
  ],
);
