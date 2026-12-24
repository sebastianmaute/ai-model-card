CREATE TABLE "version_components" (
	"version_id" uuid NOT NULL,
	"key" text NOT NULL,
	"type" text NOT NULL,
	"name" text NOT NULL,
	"version" text NOT NULL,
	"release" text,
	"source_name" text,
	"source_version" text,
	"is_internal" boolean NOT NULL,
	"checked_at" timestamp with time zone,
	"skip_reason" text,
	CONSTRAINT "version_components_version_id_key_pk" PRIMARY KEY("version_id","key"),
	CONSTRAINT "version_components_skip_reason_known" CHECK ("version_components"."skip_reason" IN ('type', 'version', 'source_package', 'release', 'internal'))
);
--> statement-breakpoint
ALTER TABLE "model_versions" ADD COLUMN "component_hash" text;--> statement-breakpoint
ALTER TABLE "model_versions" ADD COLUMN "component_count" integer;--> statement-breakpoint
ALTER TABLE "model_versions" ADD COLUMN "component_file" jsonb;--> statement-breakpoint
ALTER TABLE "model_versions" ADD COLUMN "vulnerabilities_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "version_components" ADD CONSTRAINT "version_components_version_id_model_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."model_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON version_components TO modelcard_app;
