CREATE TABLE "link_previews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"url" text NOT NULL,
	"final_url" text NOT NULL,
	"title" text,
	"description" text DEFAULT '' NOT NULL,
	"image_key" text,
	"image_width" integer,
	"image_height" integer,
	"image_color" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "link_preview_id" uuid;--> statement-breakpoint
CREATE INDEX "link_previews_url_idx" ON "link_previews" USING btree ("url","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "link_previews_image_key_idx" ON "link_previews" USING btree ("image_key");--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_link_preview_id_link_previews_id_fk" FOREIGN KEY ("link_preview_id") REFERENCES "public"."link_previews"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "posts_link_preview_idx" ON "posts" USING btree ("link_preview_id") WHERE link_preview_id is not null;