CREATE TABLE "files_to_erase" (
	"key" text PRIMARY KEY NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"tried_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "files_to_erase_tried_idx" ON "files_to_erase" USING btree ("tried_at");