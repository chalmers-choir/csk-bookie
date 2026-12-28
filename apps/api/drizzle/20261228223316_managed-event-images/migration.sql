-- Discard legacy Event images and posters; retain the Events, Performances and Bookings.
UPDATE "events" SET "image" = NULL, "poster" = NULL WHERE "image" IS NOT NULL OR "poster" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE "storage_file" (
	"id" uuid PRIMARY KEY,
	"digest" text NOT NULL,
	"delete_after" timestamp with time zone,
	"live_id" uuid GENERATED ALWAYS AS (case when delete_after is null then id end) STORED UNIQUE,
	"retry_after" timestamp with time zone
);
--> statement-breakpoint
DROP TABLE "image_files";--> statement-breakpoint
DROP TABLE "image_objects";--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "image_file_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "poster_file_id" uuid;--> statement-breakpoint
CREATE INDEX "storage_file_due" ON "storage_file" ("delete_after") WHERE "delete_after" is not null;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_image_file_id_storage_file_live_id_fkey" FOREIGN KEY ("image_file_id") REFERENCES "storage_file"("live_id");--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_poster_file_id_storage_file_live_id_fkey" FOREIGN KEY ("poster_file_id") REFERENCES "storage_file"("live_id");--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_image_reference" CHECK (("image" is null) = ("image_file_id" is null));--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_poster_reference" CHECK (("poster" is null) = ("poster_file_id" is null));