ALTER TYPE "public"."moderation_action_type" ADD VALUE 'remove_today' BEFORE 'club_take_out_post';--> statement-breakpoint
ALTER TYPE "public"."moderation_action_type" ADD VALUE 'restore_today' BEFORE 'club_take_out_post';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'today_like';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'today_mention';--> statement-breakpoint
CREATE TABLE "today_likes" (
	"today_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "today_likes_today_id_user_id_pk" PRIMARY KEY("today_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "today_posts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"author_id" uuid NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"content_warning" text,
	"paper" text NOT NULL,
	"photo_key" text,
	"photo_width" integer,
	"photo_height" integer,
	"photo_color" text,
	"alt_text" text DEFAULT '' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"removed_at" timestamp with time zone,
	"removal_rule" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "feed_settings" ADD COLUMN "today" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "today_id" uuid;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "today_id" uuid;--> statement-breakpoint
ALTER TABLE "today_likes" ADD CONSTRAINT "today_likes_today_id_today_posts_id_fk" FOREIGN KEY ("today_id") REFERENCES "public"."today_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "today_likes" ADD CONSTRAINT "today_likes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "today_posts" ADD CONSTRAINT "today_posts_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "today_likes_user_idx" ON "today_likes" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "today_posts_author_idx" ON "today_posts" USING btree ("author_id","id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "today_posts_expires_idx" ON "today_posts" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "today_posts_photo_key_idx" ON "today_posts" USING btree ("photo_key") WHERE photo_key is not null;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_today_id_today_posts_id_fk" FOREIGN KEY ("today_id") REFERENCES "public"."today_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_today_id_today_posts_id_fk" FOREIGN KEY ("today_id") REFERENCES "public"."today_posts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notifications_today_idx" ON "notifications" USING btree ("today_id") WHERE today_id is not null;--> statement-breakpoint
CREATE INDEX "reports_today_idx" ON "reports" USING btree ("today_id") WHERE today_id is not null;