ALTER TYPE "public"."moderation_action_type" ADD VALUE 'remove_club';--> statement-breakpoint
ALTER TYPE "public"."moderation_action_type" ADD VALUE 'restore_club';--> statement-breakpoint
ALTER TYPE "public"."moderation_action_type" ADD VALUE 'club_take_out_post';--> statement-breakpoint
ALTER TYPE "public"."moderation_action_type" ADD VALUE 'club_put_back_post';--> statement-breakpoint
ALTER TYPE "public"."moderation_action_type" ADD VALUE 'club_remove_member';--> statement-breakpoint
ALTER TYPE "public"."moderation_action_type" ADD VALUE 'club_let_back_in';--> statement-breakpoint
ALTER TYPE "public"."moderation_action_type" ADD VALUE 'club_add_mod';--> statement-breakpoint
ALTER TYPE "public"."moderation_action_type" ADD VALUE 'club_remove_mod';--> statement-breakpoint
ALTER TYPE "public"."moderation_action_type" ADD VALUE 'club_new_owner';--> statement-breakpoint
CREATE TABLE "club_bans" (
	"club_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_bans_club_id_user_id_pk" PRIMARY KEY("club_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "club_members" (
	"club_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"in_home" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_members_club_id_user_id_pk" PRIMARY KEY("club_id","user_id"),
	CONSTRAINT "club_members_role" CHECK (role in ('owner', 'mod', 'member'))
);
--> statement-breakpoint
CREATE TABLE "clubs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"handle" text NOT NULL,
	"name" text NOT NULL,
	"about" text DEFAULT '' NOT NULL,
	"rules" text DEFAULT '' NOT NULL,
	"member_count" integer DEFAULT 0 NOT NULL,
	"closed_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	"removal_rule" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clubs_handle_lower" CHECK (handle = lower(handle))
);
--> statement-breakpoint
ALTER TABLE "moderation_actions" ADD COLUMN "club_id" uuid;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "club_id" uuid;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "taken_out_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "club_id" uuid;--> statement-breakpoint
ALTER TABLE "club_bans" ADD CONSTRAINT "club_bans_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_bans" ADD CONSTRAINT "club_bans_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_members" ADD CONSTRAINT "club_members_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_members" ADD CONSTRAINT "club_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "club_bans_user_idx" ON "club_bans" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "club_members_user_idx" ON "club_members" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "club_members_one_owner_uq" ON "club_members" USING btree ("club_id") WHERE role = 'owner';--> statement-breakpoint
CREATE UNIQUE INDEX "clubs_handle_uq" ON "clubs" USING btree ("handle");--> statement-breakpoint
CREATE INDEX "clubs_size_idx" ON "clubs" USING btree ("member_count" DESC NULLS FIRST,"id");--> statement-breakpoint
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "moderation_actions_club_idx" ON "moderation_actions" USING btree ("club_id","id" DESC NULLS FIRST) WHERE club_id is not null;--> statement-breakpoint
CREATE INDEX "posts_club_idx" ON "posts" USING btree ("club_id","id" DESC NULLS FIRST) WHERE club_id is not null and reply_to_id is null and taken_out_at is null;