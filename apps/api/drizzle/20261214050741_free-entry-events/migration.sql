ALTER TABLE "events" ADD COLUMN "free_entry" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ALTER COLUMN "currency" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "performances" ALTER COLUMN "capacity" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_ticket_settings" CHECK (case when "free_entry"
        then "currency" is null and "price_classes" = '[]'::jsonb and not "allow_reservations"
        else "currency" is not null and jsonb_array_length("price_classes") > 0 end);