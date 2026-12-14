ALTER TABLE "events" RENAME COLUMN "description" TO "summary";--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "body" text NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "payment_note" text;