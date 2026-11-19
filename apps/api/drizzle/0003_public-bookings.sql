CREATE TABLE "ticket_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"kind" text DEFAULT 'initial' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "idempotency_key" uuid;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "request_fingerprint" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "delivery_locale" text DEFAULT 'sv' NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "number" integer;--> statement-breakpoint
WITH numbered AS (
	SELECT "id", row_number() OVER (PARTITION BY "booking_id" ORDER BY "id") AS "number"
	FROM "tickets"
)
UPDATE "tickets" SET "number" = numbered."number" FROM numbered WHERE "tickets"."id" = numbered."id";--> statement-breakpoint
ALTER TABLE "tickets" ALTER COLUMN "number" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "ticket_deliveries" ADD CONSTRAINT "ticket_deliveries_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ticket_deliveries_initial_booking_unique" ON "ticket_deliveries" USING btree ("booking_id") WHERE "ticket_deliveries"."kind" = 'initial';--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_event_idempotency_key_unique" UNIQUE("event_id","idempotency_key");--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_booking_number_unique" UNIQUE("booking_id","number");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_idempotency_pair" CHECK (("bookings"."idempotency_key" is null) = ("bookings"."request_fingerprint" is null));--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_delivery_locale" CHECK ("bookings"."delivery_locale" in ('sv', 'en'));--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_number_positive" CHECK ("tickets"."number" > 0);
