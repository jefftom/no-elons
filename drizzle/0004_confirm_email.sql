ALTER TYPE "public"."email_token_purpose" ADD VALUE 'confirm_email';--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "email_verified_at" timestamp with time zone;