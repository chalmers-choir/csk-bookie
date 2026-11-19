ALTER TABLE "ticket_deliveries" ALTER COLUMN "status" SET DEFAULT 'queued';--> statement-breakpoint
UPDATE "ticket_deliveries" SET "status" = 'queued' WHERE "status" = 'pending';--> statement-breakpoint
ALTER TABLE "ticket_deliveries" ADD COLUMN "requested_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "ticket_deliveries" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ticket_deliveries" ADD COLUMN "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "ticket_deliveries" ADD COLUMN "claim_token" uuid;--> statement-breakpoint
ALTER TABLE "ticket_deliveries" ADD COLUMN "claimed_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ticket_deliveries" ADD COLUMN "last_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ticket_deliveries" ADD COLUMN "accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ticket_deliveries" ADD COLUMN "error_category" text;--> statement-breakpoint
ALTER TABLE "ticket_deliveries" ADD CONSTRAINT "ticket_deliveries_requested_by_user_id_staff_actors_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."staff_actors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ticket_deliveries_queued_resend_unique" ON "ticket_deliveries" USING btree ("booking_id") WHERE "ticket_deliveries"."kind" = 'resend' and "ticket_deliveries"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "ticket_deliveries_due_idx" ON "ticket_deliveries" USING btree ("next_attempt_at") WHERE "ticket_deliveries"."status" = 'queued';--> statement-breakpoint
ALTER TABLE "ticket_deliveries" ADD CONSTRAINT "ticket_deliveries_kind" CHECK ("ticket_deliveries"."kind" in ('initial', 'resend'));--> statement-breakpoint
ALTER TABLE "ticket_deliveries" ADD CONSTRAINT "ticket_deliveries_status" CHECK ("ticket_deliveries"."status" in ('queued', 'accepted', 'needs_attention'));--> statement-breakpoint
ALTER TABLE "ticket_deliveries" ADD CONSTRAINT "ticket_deliveries_requester" CHECK (("ticket_deliveries"."kind" = 'resend') = ("ticket_deliveries"."requested_by_user_id" is not null));--> statement-breakpoint
ALTER TABLE "ticket_deliveries" ADD CONSTRAINT "ticket_deliveries_accepted_recorded" CHECK (("ticket_deliveries"."status" = 'accepted') = ("ticket_deliveries"."accepted_at" is not null));--> statement-breakpoint
ALTER TABLE "ticket_deliveries" ADD CONSTRAINT "ticket_deliveries_claim_pair" CHECK (("ticket_deliveries"."claim_token" is null) = ("ticket_deliveries"."claimed_until" is null));--> statement-breakpoint
ALTER TABLE "ticket_deliveries" ADD CONSTRAINT "ticket_deliveries_attempts_nonnegative" CHECK ("ticket_deliveries"."attempts" >= 0);