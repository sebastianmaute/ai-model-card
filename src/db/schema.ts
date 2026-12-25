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
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import type { Card } from "@/domain/card";
import type { Details } from "@/domain/details";
import { SKIP_REASONS } from "@/domain/vulnerabilities/component";
import {
  ANSWERS,
  EVENT_KINDS,
  FINDING_STATUSES,
  SEVERITIES,
  type FindingEvent,
  type Severity,
} from "@/domain/vulnerabilities/finding";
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
    approval?: Readonly<{
      expiresOn: string;
      approvedAt: string;
      approverName: string;
      /** IDs of serious findings without a valid answer. Only if there is a component list or a finding. */
      openFindings?: readonly string[];
      /** How far the version had been checked by then. Together with `openFindings`. */
      check?: Readonly<{ checkedAt: string | null; components: number; notChecked: number }>;
    }>;
  }>;
/** The file that a component list was read from. The file itself is not stored. */
export type ComponentFile = Readonly<{ name: string; sha256: string; uploadedAt: string }>;
/** The uploaded file after a version was created or its list was saved. Entries from before this was recorded have none. */
export type FileSnapshot = Readonly<{ componentFile: ComponentFile | null }>;
/** Serious findings that a check found for the first time, or that got worse. */
export type CheckSnapshot = Readonly<{
  serious: readonly Readonly<{
    findingId: string;
    vulnerabilityId: string;
    component: string;
    /** Decides which component a finding belongs to, so the integrity check compares it. */
    componentKey: string;
    severity: Severity;
    isExploited: boolean;
    /** Only if it is, so that older snapshots stay the same. */
    isMalicious?: true;
  }>[];
  /** Only if there are any. Findings that the source now calls differently, such as "GHSA-1 in torch 1.0". */
  renamed?: readonly Readonly<{ findingId: string; from: string; to: string }>[];
  /** Only if there are any. The others turned out to be the same vulnerability as this one. */
  joined?: readonly Readonly<{ findingId: string; about: string; componentKey: string | null; others: readonly string[]; answersCountFrom: string | null }>[];
}>;
/** Answers to findings, or decisions about them, exactly as they are stored. */
export type AnswerSnapshot = Readonly<{ events: readonly (FindingEvent & Readonly<{ about: string; componentKey: string | null }>)[] }>;
export type AddedFinding = Readonly<{ id: string; title: string; description: string; severity: Severity; url: string }>;
/** Findings that a person described. They never change afterwards. */
export type AddedSnapshot = Readonly<{ added: readonly AddedFinding[] }>;
/** What an account looked like after a change. Never contains a password. */
export type AccountSnapshot = Readonly<{ role: Role; isActive: boolean }>;

/** The certificate that a timestamp service signs with. `expires` is ISO text. */
export type TrustedSigner = Readonly<{ fingerprint: string; signer: string; issuer: string; expires: string }>;
/** All settings after a change, not only what changed. Contains nothing secret. */
export type SettingsSnapshot = Readonly<{
  settings: Readonly<{
    timestampUrl: string | null;
    /** `null` if nobody ever chose any, so that every signer is accepted. Empty if none is trusted. */
    trustedSigners: readonly TrustedSigner[] | null;
    /** PEM texts: the certificate for the signing key, and then those that connect it to the CA. */
    certificates: readonly string[];
  }>;
}>;

export type EntrySnapshot =
  | CardSnapshot
  | FileSnapshot
  | CheckSnapshot
  | AnswerSnapshot
  | AddedSnapshot
  | AccountSnapshot
  | SettingsSnapshot;

export type HistoryAction =
  | Action
  | "create"
  | "edit"
  | "export_evidence"
  | "check_vulnerabilities"
  | "answer_findings"
  | "confirm_answers"
  | "refuse_answers"
  | "add_finding"
  | "create_user"
  | "update_user"
  | "reset_password"
  | "change_password"
  | "change_settings";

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

export const FINDING_KINDS = ["known", "manual"] as const;

/** One vulnerability in one component of a version, or a problem that a person added ("manual"). */
export const findings = pgTable(
  "findings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    versionId: uuid("version_id")
      .notNull()
      .references(() => modelVersions.id),
    kind: text("kind", { enum: FINDING_KINDS }).notNull(),
    /** By value, so that a finding and its answers survive when the component is removed and added again. */
    componentKey: text("component_key"),
    componentName: text("component_name"),
    componentVersion: text("component_version"),
    vulnerabilityId: text("vulnerability_id"),
    aliases: text("aliases").array().notNull().default([]),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    severity: text("severity", { enum: SEVERITIES }).notNull(),
    isExploited: boolean("is_exploited").notNull().default(false),
    isMalicious: boolean("is_malicious").notNull().default(false),
    isReported: boolean("is_reported").notNull().default(true),
    /** Set when findings with different answers became this one. Earlier events no longer count. */
    answersCountFrom: time("answers_count_from"),
    fixedIn: text("fixed_in").array().notNull().default([]),
    url: text("url").notNull().default(""),
    source: text("source"),
    reporterId: uuid("reporter_id").references(() => users.id),
    firstSeenAt: time("first_seen_at").notNull(),
    /** Set if this turned out to be the same vulnerability as another finding, which then stands for both. */
    mergedInto: uuid("merged_into").references((): AnyPgColumn => findings.id),
    /** This and `hasChanged` are the result of `stateOf`, stored for filters and counts. Written with every event and check. */
    status: text("status", { enum: FINDING_STATUSES }).notNull(),
    hasChanged: boolean("has_changed").notNull().default(false),
  },
  (t) => [
    uniqueIndex("findings_unique")
      .on(t.versionId, t.componentKey, t.vulnerabilityId)
      .where(sql`${t.mergedInto} IS NULL`),
    index("findings_version").on(t.versionId),
    check("findings_kind_known", oneOf(t.kind, FINDING_KINDS)),
    check("findings_severity_known", oneOf(t.severity, SEVERITIES)),
    check("findings_status_known", oneOf(t.status, FINDING_STATUSES)),
    check(
      "findings_known_complete",
      sql`${t.kind} <> 'known' OR (${t.componentKey} IS NOT NULL AND ${t.vulnerabilityId} IS NOT NULL AND ${t.source} IS NOT NULL)`,
    ),
    check("findings_manual_complete", sql`${t.kind} <> 'manual' OR ${t.reporterId} IS NOT NULL`),
  ],
);

/** Answers and what approvers decided about them. Can only be added, like the history itself. */
export const findingEvents = pgTable(
  "finding_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    findingId: uuid("finding_id")
      .notNull()
      .references(() => findings.id),
    kind: text("kind", { enum: EVENT_KINDS }).notNull(),
    answer: text("answer", { enum: ANSWERS }),
    reason: text("reason"),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => users.id),
    at: time("at").notNull(),
    severity: text("severity", { enum: SEVERITIES }).notNull(),
    isExploited: boolean("is_exploited").notNull(),
    isMalicious: boolean("is_malicious").notNull().default(false),
  },
  (t) => [
    index("finding_events_finding").on(t.findingId),
    check("finding_events_kind_known", oneOf(t.kind, EVENT_KINDS)),
    check("finding_events_answer_known", oneOf(t.answer, ANSWERS)),
    check("finding_events_severity_known", oneOf(t.severity, SEVERITIES)),
    check("finding_events_answer_complete", sql`(${t.kind} = 'answer') = (${t.answer} IS NOT NULL)`),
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
    snapshot: jsonb("snapshot").$type<EntrySnapshot>(),
    /** The hash of the entry before. Unique, so that the chain cannot fork. */
    prevHash: text("prev_hash").notNull(),
    hash: text("hash").notNull(),
  },
  (t) => [
    uniqueIndex("history_entries_seq").on(t.seq),
    // The integrity check starts with entry 1.
    check("history_entries_seq_positive", sql`${t.seq} >= 1`),
    uniqueIndex("history_entries_prev_hash").on(t.prevHash),
    index("history_entries_version").on(t.versionId),
    index("history_entries_subject_user").on(t.subjectUserId),
    index("history_entries_settings").on(t.seq).where(sql`${t.action} = 'change_settings'`),
    check(
      "history_entries_has_subject",
      sql`${t.modelId} IS NOT NULL OR ${t.subjectUserId} IS NOT NULL OR ${t.action} = 'change_settings'`,
    ),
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
