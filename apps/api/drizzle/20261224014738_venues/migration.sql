CREATE TABLE "venues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL,
	"address" text NOT NULL,
	"directions" text
);
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "directions" text;--> statement-breakpoint
ALTER TABLE "performances" ADD COLUMN "directions" text;--> statement-breakpoint
CREATE UNIQUE INDEX "venues_name_unique" ON "venues" (lower("name"));--> statement-breakpoint
ALTER TABLE "performances" ADD CONSTRAINT "performances_directions_need_location" CHECK ("directions" is null or "venue" is not null);