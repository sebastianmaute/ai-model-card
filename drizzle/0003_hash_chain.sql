ALTER TABLE "history_entries" ALTER COLUMN "seq" DROP IDENTITY;--> statement-breakpoint
ALTER TABLE "history_entries" ADD COLUMN "prev_hash" text NOT NULL;--> statement-breakpoint
ALTER TABLE "history_entries" ADD COLUMN "hash" text NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "history_entries_prev_hash" ON "history_entries" USING btree ("prev_hash");