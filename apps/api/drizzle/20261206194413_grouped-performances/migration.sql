CREATE TABLE "concert_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"slug" text NOT NULL UNIQUE,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"first_published_at" timestamp with time zone,
	"price_classes" jsonb NOT NULL,
	"allow_reservations" boolean DEFAULT false NOT NULL,
	"currency" text NOT NULL,
	CONSTRAINT "concert_events_slug_format" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "concert_events_currency_code" CHECK ("currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE "staff_performance_assignments" (
	"grant_id" uuid,
	"performance_id" uuid,
	CONSTRAINT "staff_performance_assignments_pkey" PRIMARY KEY("grant_id","performance_id")
);
--> statement-breakpoint
ALTER TABLE "events" DROP CONSTRAINT "events_currency_code";
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "concert_id" uuid;
--> statement-breakpoint
INSERT INTO "concert_events" ("slug", "title", "description", "first_published_at", "price_classes", "allow_reservations", "currency")
SELECT "slug", "title", "description", "first_published_at", "price_classes", "allow_reservations", "currency" FROM "events";
--> statement-breakpoint
UPDATE "events" SET "concert_id" = "concert_events"."id"
FROM "concert_events" WHERE "events"."slug" = "concert_events"."slug";
--> statement-breakpoint
ALTER TABLE "events" ALTER COLUMN "concert_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "title";
--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "description";
--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "currency";
--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "price_classes";
--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "allow_reservations";
--> statement-breakpoint
CREATE INDEX "events_concert_idx" ON "events" ("concert_id");
--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_concert_id_concert_events_id_fkey" FOREIGN KEY ("concert_id") REFERENCES "concert_events"("id");
--> statement-breakpoint
ALTER TABLE "staff_performance_assignments" ADD CONSTRAINT "staff_performance_assignments_V817BWS7XjM7_fkey" FOREIGN KEY ("grant_id") REFERENCES "staff_event_grants"("id");
--> statement-breakpoint
ALTER TABLE "staff_performance_assignments" ADD CONSTRAINT "staff_performance_assignments_performance_id_events_id_fkey" FOREIGN KEY ("performance_id") REFERENCES "events"("id");
--> statement-breakpoint
INSERT INTO "staff_performance_assignments" ("grant_id", "performance_id")
SELECT "id", "event_id" FROM "staff_event_grants" WHERE "code_digest" IS NOT NULL;
