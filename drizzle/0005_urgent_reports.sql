ALTER TYPE "public"."moderation_action_type" ADD VALUE 'grant_role';--> statement-breakpoint
ALTER TYPE "public"."moderation_action_type" ADD VALUE 'revoke_role';--> statement-breakpoint
DROP INDEX "reports_status_idx";--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "priority" smallint DEFAULT 3 NOT NULL;--> statement-breakpoint
-- Reports already waiting get the priority of their rule (see src/lib/rules.ts).
UPDATE "reports" SET "priority" = CASE WHEN "rule" IN ('violence', 'privacy', 'csam', 'ncii') THEN 1 ELSE 2 END WHERE "rule" IN ('violence', 'privacy', 'csam', 'ncii', 'harassment', 'hate', 'illegal');--> statement-breakpoint
CREATE INDEX "reports_queue_idx" ON "reports" USING btree ("status","priority","id");