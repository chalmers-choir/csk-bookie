ALTER TABLE "staff_actors" ADD COLUMN "display_name" text;--> statement-breakpoint
ALTER TABLE "staff_event_grants" ADD COLUMN "code_digest" text;--> statement-breakpoint
ALTER TABLE "staff_event_grants" ADD COLUMN "issued_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_event_grants" ADD CONSTRAINT "staff_event_grant_code_digest_unique" UNIQUE("code_digest");