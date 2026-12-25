CREATE TABLE "history_anchors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigint NOT NULL,
	"hash" text NOT NULL,
	"method" text NOT NULL,
	"provider" text NOT NULL,
	"proof" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "history_anchors_method_known" CHECK ("history_anchors"."method" IN ('rfc3161', 'opentimestamps'))
);
--> statement-breakpoint
CREATE INDEX "history_anchors_seq" ON "history_anchors" USING btree ("seq");--> statement-breakpoint
CREATE INDEX "history_anchors_hash" ON "history_anchors" USING btree ("hash");--> statement-breakpoint
GRANT SELECT, INSERT ON history_anchors TO modelcard_app;--> statement-breakpoint
CREATE TRIGGER history_anchors_are_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON history_anchors
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_history_change();
