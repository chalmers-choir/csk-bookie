CREATE TABLE "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"actor_id" uuid,
	"booking_id" uuid,
	"performance_id" uuid,
	"details" jsonb DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cancellations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"booking_id" uuid NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"request_fingerprint" text NOT NULL,
	"ticket_numbers" jsonb NOT NULL,
	"refund_id" uuid,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cancellations_booking_key_unique" UNIQUE("booking_id","idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"booking_id" uuid NOT NULL,
	"method" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"status" text NOT NULL,
	"mollie_refund_id" text CONSTRAINT "refunds_mollie_refund_id_unique" UNIQUE,
	"requested_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refunds_amount_positive" CHECK ("amount_minor" > 0),
	CONSTRAINT "refunds_method" CHECK ("method" in ('mollie', 'manual')),
	CONSTRAINT "refunds_status" CHECK ("status" in ('requested', 'queued', 'pending', 'processing', 'refunded', 'failed', 'canceled')),
	CONSTRAINT "refunds_manual_by_staff" CHECK ("method" = 'mollie' or ("requested_by_user_id" is not null and "mollie_refund_id" is null and "status" = 'refunded'))
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "voided_minor" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "released_discount_quantity" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "charged_back_minor" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "payment_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "review_reason" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "review_opened_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "voided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "void_reason" text;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "voided_by_user_id" uuid;--> statement-breakpoint
CREATE INDEX "audit_events_booking_idx" ON "audit_events" ("booking_id","occurred_at");--> statement-breakpoint
CREATE INDEX "audit_events_occurred_idx" ON "audit_events" ("occurred_at");--> statement-breakpoint
CREATE INDEX "audit_events_kind_idx" ON "audit_events" ("kind") WHERE "booking_id" is null;--> statement-breakpoint
CREATE INDEX "bookings_review_idx" ON "bookings" ("review_opened_at") WHERE "review_reason" is not null;--> statement-breakpoint
CREATE INDEX "refunds_booking_idx" ON "refunds" ("booking_id");--> statement-breakpoint
CREATE INDEX "refunds_open_idx" ON "refunds" ("updated_at") WHERE "status" in ('requested', 'queued', 'pending', 'processing');--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_id_staff_actors_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "staff_actors"("id");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_booking_id_bookings_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_performance_id_performances_id_fkey" FOREIGN KEY ("performance_id") REFERENCES "performances"("id");--> statement-breakpoint
ALTER TABLE "cancellations" ADD CONSTRAINT "cancellations_booking_id_bookings_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id");--> statement-breakpoint
ALTER TABLE "cancellations" ADD CONSTRAINT "cancellations_refund_id_refunds_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "refunds"("id");--> statement-breakpoint
ALTER TABLE "cancellations" ADD CONSTRAINT "cancellations_created_by_user_id_staff_actors_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "staff_actors"("id");--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_booking_id_bookings_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id");--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_requested_by_user_id_staff_actors_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "staff_actors"("id");--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_voided_by_user_id_staff_actors_id_fkey" FOREIGN KEY ("voided_by_user_id") REFERENCES "staff_actors"("id");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_voided_minor" CHECK ("voided_minor" >= 0);--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_released_discount" CHECK ("released_discount_quantity" >= 0);--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_charged_back" CHECK ("charged_back_minor" >= 0);--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_review_pair" CHECK (("review_reason" is null) = ("review_opened_at" is null));--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_void_pair" CHECK (("voided_at" is null) = ("void_reason" is null));