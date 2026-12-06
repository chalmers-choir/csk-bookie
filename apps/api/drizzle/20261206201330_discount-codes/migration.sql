CREATE TABLE "discount_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"concert_id" uuid NOT NULL,
	"price_class_id" uuid NOT NULL,
	"code" text NOT NULL,
	"note" text,
	"ticket_limit" integer,
	"expires_at" timestamp with time zone,
	"disabled_at" timestamp with time zone,
	CONSTRAINT "discount_codes_concert_code_key" UNIQUE("concert_id","code"),
	CONSTRAINT "discount_codes_format" CHECK ("code" ~ '^[A-Z0-9_-]{1,64}$'),
	CONSTRAINT "discount_codes_ticket_limit_positive" CHECK ("ticket_limit" > 0)
);
--> statement-breakpoint
CREATE TABLE "discount_price_classes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"concert_id" uuid NOT NULL,
	"name" text NOT NULL,
	"price_minor" integer NOT NULL,
	CONSTRAINT "discount_price_classes_concert_id_key" UNIQUE("concert_id","id"),
	CONSTRAINT "discount_price_classes_price_nonnegative" CHECK ("price_minor" >= 0)
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "discount_code_id" uuid;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "discounted_quantity" integer;--> statement-breakpoint
ALTER TABLE "online_checkouts" ADD COLUMN "discount_code_id" uuid;--> statement-breakpoint
ALTER TABLE "online_checkouts" ADD COLUMN "discounted_quantity" integer;--> statement-breakpoint
CREATE INDEX "bookings_discount_code_idx" ON "bookings" ("discount_code_id");--> statement-breakpoint
CREATE INDEX "online_checkouts_discount_code_idx" ON "online_checkouts" ("discount_code_id");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_discount_code_id_discount_codes_id_fkey" FOREIGN KEY ("discount_code_id") REFERENCES "discount_codes"("id");--> statement-breakpoint
ALTER TABLE "discount_codes" ADD CONSTRAINT "discount_codes_scoped_price_class_fk" FOREIGN KEY ("concert_id","price_class_id") REFERENCES "discount_price_classes"("concert_id","id");--> statement-breakpoint
ALTER TABLE "discount_price_classes" ADD CONSTRAINT "discount_price_classes_concert_id_concert_events_id_fkey" FOREIGN KEY ("concert_id") REFERENCES "concert_events"("id");--> statement-breakpoint
ALTER TABLE "online_checkouts" ADD CONSTRAINT "online_checkouts_discount_code_id_discount_codes_id_fkey" FOREIGN KEY ("discount_code_id") REFERENCES "discount_codes"("id");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_discount_pair" CHECK (("discount_code_id" is null) = ("discounted_quantity" is null)
        and "discounted_quantity" between 1 and 10);--> statement-breakpoint
ALTER TABLE "online_checkouts" ADD CONSTRAINT "online_checkouts_discount_pair" CHECK (("discount_code_id" is null) = ("discounted_quantity" is null)
        and "discounted_quantity" between 1 and "quantity");