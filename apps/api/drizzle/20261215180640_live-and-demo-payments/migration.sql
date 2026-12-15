CREATE TABLE "demo_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"payment_id" text UNIQUE,
	"unit_minor" integer NOT NULL,
	"quantity" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"webhook_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "allow_online" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "online_checkouts" ADD COLUMN "last_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "online_checkouts" ADD COLUMN "show_snapshot" text;--> statement-breakpoint
ALTER TABLE "online_checkouts" ADD COLUMN "live" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "online_checkouts" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
CREATE INDEX "online_checkouts_history_idx" ON "online_checkouts" ("live","created_at","id");