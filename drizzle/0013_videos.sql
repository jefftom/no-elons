CREATE TYPE "public"."video_state" AS ENUM('converting', 'ready', 'failed');--> statement-breakpoint
CREATE TABLE "video_uploads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"state" "video_state" DEFAULT 'converting' NOT NULL,
	"progress" smallint DEFAULT 0 NOT NULL,
	"problem" text,
	"video_key" text,
	"cover_key" text,
	"thumb_key" text,
	"width" integer DEFAULT 0 NOT NULL,
	"height" integer DEFAULT 0 NOT NULL,
	"color" text DEFAULT '#888888' NOT NULL,
	"video_ms" integer DEFAULT 0 NOT NULL,
	"has_sound" boolean DEFAULT false NOT NULL,
	"alive_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "feed_settings" ADD COLUMN "videos" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "post_media" ADD COLUMN "video_key" text;--> statement-breakpoint
ALTER TABLE "post_media" ADD COLUMN "video_ms" integer;--> statement-breakpoint
ALTER TABLE "post_media" ADD COLUMN "has_sound" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "post_media" ADD COLUMN "captions" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "has_video" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "video_uploads" ADD CONSTRAINT "video_uploads_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "video_uploads_owner_idx" ON "video_uploads" USING btree ("owner_id","id");--> statement-breakpoint
CREATE INDEX "video_uploads_video_key_idx" ON "video_uploads" USING btree ("video_key");--> statement-breakpoint
CREATE INDEX "video_uploads_cover_key_idx" ON "video_uploads" USING btree ("cover_key");--> statement-breakpoint
CREATE INDEX "video_uploads_thumb_key_idx" ON "video_uploads" USING btree ("thumb_key");--> statement-breakpoint
CREATE INDEX "post_media_video_key_idx" ON "post_media" USING btree ("video_key") WHERE video_key is not null;--> statement-breakpoint
CREATE INDEX "posts_videos_idx" ON "posts" USING btree ("id" DESC NULLS FIRST) WHERE has_video and repost_of_id is null and deleted_at is null and removed_at is null;