CREATE TABLE "online_checkouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"request_fingerprint" text NOT NULL,
	"booker_name" text NOT NULL,
	"booker_email" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"delivery_locale" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"mollie_payment_id" text,
	"checkout_url" text,
	"booking_id" uuid,
	CONSTRAINT "online_checkouts_molliePaymentId_unique" UNIQUE("mollie_payment_id"),
	CONSTRAINT "online_checkouts_bookingId_unique" UNIQUE("booking_id"),
	CONSTRAINT "online_checkouts_event_key_unique" UNIQUE("event_id","idempotency_key"),
	CONSTRAINT "online_checkouts_price" CHECK ("online_checkouts"."currency" = 'SEK' and "online_checkouts"."unit_price_minor" > 0),
	CONSTRAINT "online_checkouts_quantity" CHECK ("online_checkouts"."quantity" between 1 and 10),
	CONSTRAINT "online_checkouts_status" CHECK ("online_checkouts"."status" in ('pending', 'failed', 'confirmed', 'needs_review')),
	CONSTRAINT "online_checkouts_confirmation" CHECK (("online_checkouts"."booking_id" is not null) = ("online_checkouts"."status" = 'confirmed'))
);
--> statement-breakpoint
ALTER TABLE "bookings" DROP CONSTRAINT "bookings_payment_attribution";--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "mollie_payment_id" text;--> statement-breakpoint
ALTER TABLE "online_checkouts" ADD CONSTRAINT "online_checkouts_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_checkouts" ADD CONSTRAINT "online_checkouts_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "online_checkouts_active_event_idx" ON "online_checkouts" USING btree ("event_id","expires_at") WHERE "online_checkouts"."status" = 'pending';--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_molliePaymentId_unique" UNIQUE("mollie_payment_id");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_payment_attribution" CHECK (num_nonnulls("bookings"."paid_by_user_id", "bookings"."mollie_payment_id") = case when "bookings"."paid_at" is null then 0 else 1 end);