CREATE TABLE "feed_settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"reposts" boolean DEFAULT true NOT NULL,
	"replies" boolean DEFAULT true NOT NULL,
	"text" boolean DEFAULT true NOT NULL,
	"photos" boolean DEFAULT true NOT NULL,
	"links" boolean DEFAULT true NOT NULL,
	"hidden_words" text[] DEFAULT '{}'::text[] NOT NULL
);
--> statement-breakpoint
CREATE TABLE "topic_follows" (
	"user_id" uuid NOT NULL,
	"tag" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "topic_follows_user_id_tag_pk" PRIMARY KEY("user_id","tag")
);
--> statement-breakpoint
DROP INDEX "bookmarks_user_idx";--> statement-breakpoint
DROP INDEX "follows_followee_idx";--> statement-breakpoint
DROP INDEX "follows_follower_idx";--> statement-breakpoint
DROP INDEX "likes_user_idx";--> statement-breakpoint
DROP INDEX "link_previews_url_idx";--> statement-breakpoint
DROP INDEX "lists_owner_idx";--> statement-breakpoint
DROP INDEX "moderation_actions_created_idx";--> statement-breakpoint
DROP INDEX "notifications_recipient_idx";--> statement-breakpoint
DROP INDEX "post_hashtags_tag_idx";--> statement-breakpoint
DROP INDEX "posts_author_idx";--> statement-breakpoint
DROP INDEX "posts_live_idx";--> statement-breakpoint
DROP INDEX "posts_photos_idx";--> statement-breakpoint
ALTER TABLE "follows" ADD COLUMN "amount" text DEFAULT 'all' NOT NULL;--> statement-breakpoint
ALTER TABLE "feed_settings" ADD CONSTRAINT "feed_settings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_follows" ADD CONSTRAINT "topic_follows_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bookmarks_user_idx" ON "bookmarks" USING btree ("user_id","id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "follows_followee_idx" ON "follows" USING btree ("followee_id","id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "follows_follower_idx" ON "follows" USING btree ("follower_id","id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "likes_user_idx" ON "likes" USING btree ("user_id","id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "link_previews_url_idx" ON "link_previews" USING btree ("url","id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "lists_owner_idx" ON "lists" USING btree ("owner_id","id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "moderation_actions_created_idx" ON "moderation_actions" USING btree ("id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "notifications_recipient_idx" ON "notifications" USING btree ("recipient_id","id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "post_hashtags_tag_idx" ON "post_hashtags" USING btree ("tag","post_id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "posts_author_idx" ON "posts" USING btree ("author_id","id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "posts_live_idx" ON "posts" USING btree ("id" DESC NULLS FIRST) WHERE deleted_at is null and removed_at is null;--> statement-breakpoint
CREATE INDEX "posts_photos_idx" ON "posts" USING btree ("id" DESC NULLS FIRST) WHERE media_count > 0 and repost_of_id is null and deleted_at is null and removed_at is null;--> statement-breakpoint
ALTER TABLE "follows" ADD CONSTRAINT "follows_amount" CHECK (amount in ('all', 'no_reposts', 'daily'));