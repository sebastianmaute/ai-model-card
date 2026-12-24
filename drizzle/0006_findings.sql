CREATE TABLE "finding_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"finding_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"answer" text,
	"reason" text,
	"actor_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"severity" text NOT NULL,
	"is_exploited" boolean NOT NULL,
	CONSTRAINT "finding_events_kind_known" CHECK ("finding_events"."kind" IN ('answer', 'confirm', 'refuse')),
	CONSTRAINT "finding_events_answer_known" CHECK ("finding_events"."answer" IN ('affected', 'not_affected', 'fixed')),
	CONSTRAINT "finding_events_severity_known" CHECK ("finding_events"."severity" IN ('critical', 'high', 'medium', 'low', 'unknown')),
	CONSTRAINT "finding_events_answer_complete" CHECK (("finding_events"."kind" = 'answer') = ("finding_events"."answer" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "findings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"component_key" text,
	"component_name" text,
	"component_version" text,
	"vulnerability_id" text,
	"aliases" text[] DEFAULT '{}' NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"severity" text NOT NULL,
	"is_exploited" boolean DEFAULT false NOT NULL,
	"is_malicious" boolean DEFAULT false NOT NULL,
	"is_reported" boolean DEFAULT true NOT NULL,
	"answers_count_from" timestamp with time zone,
	"fixed_in" text[] DEFAULT '{}' NOT NULL,
	"url" text DEFAULT '' NOT NULL,
	"source" text,
	"reporter_id" uuid,
	"first_seen_at" timestamp with time zone NOT NULL,
	"merged_into" uuid,
	"status" text NOT NULL,
	CONSTRAINT "findings_kind_known" CHECK ("findings"."kind" IN ('known', 'manual')),
	CONSTRAINT "findings_severity_known" CHECK ("findings"."severity" IN ('critical', 'high', 'medium', 'low', 'unknown')),
	CONSTRAINT "findings_status_known" CHECK ("findings"."status" IN ('open', 'waiting', 'affected', 'not_affected', 'fixed', 'gone')),
	CONSTRAINT "findings_known_complete" CHECK ("findings"."kind" <> 'known' OR ("findings"."component_key" IS NOT NULL AND "findings"."vulnerability_id" IS NOT NULL AND "findings"."source" IS NOT NULL)),
	CONSTRAINT "findings_manual_complete" CHECK ("findings"."kind" <> 'manual' OR "findings"."reporter_id" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "finding_events" ADD CONSTRAINT "finding_events_finding_id_findings_id_fk" FOREIGN KEY ("finding_id") REFERENCES "public"."findings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finding_events" ADD CONSTRAINT "finding_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "findings" ADD CONSTRAINT "findings_version_id_model_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."model_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "findings" ADD CONSTRAINT "findings_reporter_id_users_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "findings" ADD CONSTRAINT "findings_merged_into_findings_id_fk" FOREIGN KEY ("merged_into") REFERENCES "public"."findings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finding_events_finding" ON "finding_events" USING btree ("finding_id");--> statement-breakpoint
CREATE UNIQUE INDEX "findings_unique" ON "findings" USING btree ("version_id","component_key","vulnerability_id") WHERE "findings"."merged_into" IS NULL;--> statement-breakpoint
CREATE INDEX "findings_version" ON "findings" USING btree ("version_id");--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON findings TO modelcard_app;--> statement-breakpoint
GRANT SELECT, INSERT ON finding_events TO modelcard_app;--> statement-breakpoint
CREATE TRIGGER finding_events_are_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON finding_events
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_history_change();
