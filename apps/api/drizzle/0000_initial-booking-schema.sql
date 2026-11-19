CREATE TYPE "public"."event_status" AS ENUM('draft', 'published');--> statement-breakpoint
CREATE TYPE "public"."staff_role" AS ENUM('organizer', 'door');--> statement-breakpoint
CREATE TABLE "bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"booker_name" text NOT NULL,
	"booker_email" text NOT NULL,
	"unit_price_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paid_at" timestamp with time zone,
	"paid_by_user_id" uuid,
	CONSTRAINT "bookings_reference_unique" UNIQUE("reference"),
	CONSTRAINT "bookings_unit_price_nonnegative" CHECK ("bookings"."unit_price_minor" >= 0),
	CONSTRAINT "bookings_currency_code" CHECK ("bookings"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "bookings_payment_attribution" CHECK (("bookings"."paid_at" is null) = ("bookings"."paid_by_user_id" is null))
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"venue" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"time_zone" text NOT NULL,
	"capacity" integer NOT NULL,
	"status" "event_status" DEFAULT 'draft' NOT NULL,
	"booking_opens_at" timestamp with time zone,
	"booking_closes_at" timestamp with time zone,
	"door_price_minor" integer NOT NULL,
	"currency" text NOT NULL,
	CONSTRAINT "events_slug_unique" UNIQUE("slug"),
	CONSTRAINT "events_capacity_nonnegative" CHECK ("events"."capacity" >= 0),
	CONSTRAINT "events_door_price_nonnegative" CHECK ("events"."door_price_minor" >= 0),
	CONSTRAINT "events_currency_code" CHECK ("events"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "events_slug_format" CHECK ("events"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "events_booking_window_order" CHECK ("events"."booking_opens_at" < "events"."booking_closes_at")
);
--> statement-breakpoint
CREATE TABLE "staff_actors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_issuer" text NOT NULL,
	"provider_subject" text NOT NULL,
	"role" "staff_role" NOT NULL,
	CONSTRAINT "staff_provider_identity_unique" UNIQUE("provider_issuer","provider_subject")
);
--> statement-breakpoint
CREATE TABLE "tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"scan_code" text NOT NULL,
	"checked_in_at" timestamp with time zone,
	"checked_in_by_user_id" uuid,
	CONSTRAINT "tickets_scan_code_unique" UNIQUE("scan_code"),
	CONSTRAINT "tickets_check_in_attribution" CHECK (("tickets"."checked_in_at" is null) = ("tickets"."checked_in_by_user_id" is null))
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_paid_by_user_id_staff_actors_id_fk" FOREIGN KEY ("paid_by_user_id") REFERENCES "public"."staff_actors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_checked_in_by_user_id_staff_actors_id_fk" FOREIGN KEY ("checked_in_by_user_id") REFERENCES "public"."staff_actors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bookings_event_idx" ON "bookings" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "tickets_booking_idx" ON "tickets" USING btree ("booking_id");