ALTER TABLE "bookings" DROP CONSTRAINT "bookings_unit_price_nonnegative";--> statement-breakpoint
ALTER TABLE "events" DROP CONSTRAINT "events_door_price_nonnegative";--> statement-breakpoint
ALTER TABLE "online_checkouts" DROP CONSTRAINT "online_checkouts_price";--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "lines" jsonb;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "price_classes" jsonb;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "allow_reservations" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "online_checkouts" ADD COLUMN "lines" jsonb;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "price_class_name" text;--> statement-breakpoint
UPDATE "events" SET "price_classes" = jsonb_build_array(jsonb_build_object(
  'id', "id", 'name', 'Ordinary', 'onlinePriceMinor', "door_price_minor", 'doorPriceMinor', null
));--> statement-breakpoint
UPDATE "bookings" SET "lines" = jsonb_build_array(jsonb_build_object(
  'classId', "event_id", 'name', 'Ordinary', 'unitPriceMinor', "unit_price_minor",
  'quantity', (SELECT count(*) FROM "tickets" WHERE "booking_id" = "bookings"."id")
));--> statement-breakpoint
UPDATE "online_checkouts" SET "lines" = jsonb_build_array(jsonb_build_object(
  'classId', "event_id", 'name', 'Ordinary', 'unitPriceMinor', "unit_price_minor", 'quantity', "quantity"
));--> statement-breakpoint
UPDATE "tickets" SET "price_class_name" = 'Ordinary';--> statement-breakpoint
ALTER TABLE "bookings" ALTER COLUMN "lines" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ALTER COLUMN "price_classes" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "online_checkouts" ALTER COLUMN "lines" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ALTER COLUMN "price_class_name" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" DROP COLUMN "unit_price_minor";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "door_price_minor";--> statement-breakpoint
ALTER TABLE "online_checkouts" DROP COLUMN "unit_price_minor";--> statement-breakpoint
ALTER TABLE "online_checkouts" ADD CONSTRAINT "online_checkouts_price" CHECK ("online_checkouts"."currency" = 'SEK');
