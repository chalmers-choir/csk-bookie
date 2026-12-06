-- An Event (formerly concert_events) has Performances (formerly events). Rows are renamed in place.
ALTER TYPE "event_status" RENAME TO "performance_status";--> statement-breakpoint
ALTER TABLE "events" RENAME TO "performances";--> statement-breakpoint
ALTER TABLE "concert_events" RENAME TO "events";--> statement-breakpoint

-- Performances lose their own slug. Guests reach them through the Event link.
ALTER TABLE "performances" DROP COLUMN "slug";--> statement-breakpoint
ALTER TABLE "performances" RENAME COLUMN "concert_id" TO "event_id";--> statement-breakpoint
ALTER TABLE "performances" RENAME CONSTRAINT "events_pkey" TO "performances_pkey";--> statement-breakpoint
ALTER TABLE "performances" RENAME CONSTRAINT "events_capacity_nonnegative" TO "performances_capacity_nonnegative";--> statement-breakpoint
ALTER TABLE "performances" RENAME CONSTRAINT "events_publication_recorded" TO "performances_publication_recorded";--> statement-breakpoint
ALTER TABLE "performances" RENAME CONSTRAINT "events_booking_window_order" TO "performances_booking_window_order";--> statement-breakpoint
ALTER TABLE "performances" RENAME CONSTRAINT "events_concert_id_concert_events_id_fkey" TO "performances_event_id_events_id_fkey";--> statement-breakpoint
ALTER INDEX "events_concert_idx" RENAME TO "performances_event_idx";--> statement-breakpoint

ALTER TABLE "events" RENAME CONSTRAINT "concert_events_pkey" TO "events_pkey";--> statement-breakpoint
ALTER TABLE "events" RENAME CONSTRAINT "concert_events_slug_key" TO "events_slug_unique";--> statement-breakpoint
ALTER TABLE "events" RENAME CONSTRAINT "concert_events_slug_format" TO "events_slug_format";--> statement-breakpoint
ALTER TABLE "events" RENAME CONSTRAINT "concert_events_currency_code" TO "events_currency_code";--> statement-breakpoint

ALTER TABLE "bookings" RENAME COLUMN "event_id" TO "performance_id";--> statement-breakpoint
ALTER TABLE "bookings" RENAME CONSTRAINT "bookings_event_id_events_id_fk" TO "bookings_performance_id_performances_id_fkey";--> statement-breakpoint
ALTER TABLE "bookings" RENAME CONSTRAINT "bookings_event_idempotency_key_unique" TO "bookings_performance_idempotency_key_unique";--> statement-breakpoint
ALTER INDEX "bookings_event_idx" RENAME TO "bookings_performance_idx";--> statement-breakpoint

ALTER TABLE "online_checkouts" RENAME COLUMN "event_id" TO "performance_id";--> statement-breakpoint
ALTER TABLE "online_checkouts" RENAME CONSTRAINT "online_checkouts_event_id_events_id_fk" TO "online_checkouts_performance_id_performances_id_fkey";--> statement-breakpoint
ALTER TABLE "online_checkouts" RENAME CONSTRAINT "online_checkouts_event_key_unique" TO "online_checkouts_performance_key_unique";--> statement-breakpoint
ALTER INDEX "online_checkouts_active_event_idx" RENAME TO "online_checkouts_active_performance_idx";--> statement-breakpoint

ALTER TABLE "ticket_check_ins" RENAME COLUMN "event_id" TO "performance_id";--> statement-breakpoint
ALTER TABLE "ticket_check_ins" RENAME CONSTRAINT "ticket_check_ins_event_id_events_id_fk" TO "ticket_check_ins_performance_id_performances_id_fkey";--> statement-breakpoint
ALTER INDEX "ticket_check_ins_event_idx" RENAME TO "ticket_check_ins_performance_idx";--> statement-breakpoint

ALTER TABLE "door_command_receipts" RENAME COLUMN "event_id" TO "performance_id";--> statement-breakpoint
ALTER TABLE "door_command_receipts" RENAME CONSTRAINT "door_command_receipts_event_id_events_id_fk" TO "door_command_receipts_performance_id_performances_id_fkey";--> statement-breakpoint

ALTER TABLE "discount_price_classes" RENAME COLUMN "concert_id" TO "event_id";--> statement-breakpoint
ALTER TABLE "discount_price_classes" RENAME CONSTRAINT "discount_price_classes_concert_id_concert_events_id_fkey" TO "discount_price_classes_event_id_events_id_fkey";--> statement-breakpoint
ALTER TABLE "discount_price_classes" RENAME CONSTRAINT "discount_price_classes_concert_id_key" TO "discount_price_classes_event_id_key";--> statement-breakpoint
ALTER TABLE "discount_codes" RENAME COLUMN "concert_id" TO "event_id";--> statement-breakpoint
ALTER TABLE "discount_codes" RENAME CONSTRAINT "discount_codes_concert_code_key" TO "discount_codes_event_code_key";--> statement-breakpoint

ALTER TABLE "staff_performance_assignments" RENAME CONSTRAINT "staff_performance_assignments_performance_id_events_id_fkey" TO "staff_performance_assignments_w4C0dhn7vj2z_fkey";--> statement-breakpoint

-- Every door grant now reaches Performances through assignments and belongs to the Event.
INSERT INTO "staff_performance_assignments" ("grant_id", "performance_id")
SELECT "id", "event_id" FROM "staff_event_grants" WHERE "code_digest" IS NULL
ON CONFLICT DO NOTHING;--> statement-breakpoint
ALTER TABLE "staff_event_grants" DROP CONSTRAINT "staff_event_grants_event_id_events_id_fk";--> statement-breakpoint
UPDATE "staff_event_grants" SET "event_id" = "performances"."event_id"
FROM "performances" WHERE "performances"."id" = "staff_event_grants"."event_id";--> statement-breakpoint
ALTER TABLE "staff_event_grants" ADD CONSTRAINT "staff_event_grants_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "events"("id");--> statement-breakpoint
ALTER TABLE "staff_event_grants" DROP COLUMN "expires_at";
