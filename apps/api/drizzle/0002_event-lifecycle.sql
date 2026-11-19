ALTER TABLE "events" ADD COLUMN "first_published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "bookings_paused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "events"
SET "first_published_at" = now()
WHERE "status" = 'published'
   OR EXISTS (SELECT 1 FROM "bookings" WHERE "bookings"."event_id" = "events"."id");--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_publication_recorded" CHECK ("events"."status" <> 'published' or "events"."first_published_at" is not null);
