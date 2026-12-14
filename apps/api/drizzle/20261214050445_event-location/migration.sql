ALTER TABLE "events" ADD COLUMN "venue" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "address" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "performances" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "performances" ALTER COLUMN "venue" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "performances" ADD CONSTRAINT "performances_location_override_complete" CHECK (("venue" is null) = ("address" is null));