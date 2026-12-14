CREATE TABLE "image_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"content_type" text NOT NULL,
	"bytes" bytea NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "image" jsonb;