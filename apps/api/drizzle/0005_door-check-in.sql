CREATE TABLE "door_command_receipts" (
	"event_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"kind" text NOT NULL,
	"request_fingerprint" text NOT NULL,
	"ticket_id" uuid,
	"response_status" integer,
	"response_body" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "door_command_receipts_pk" PRIMARY KEY("event_id","actor_id","idempotency_key"),
	CONSTRAINT "door_command_receipts_kind" CHECK ("door_command_receipts"."kind" in ('check_in', 'undo_check_in')),
	CONSTRAINT "door_command_receipts_outcome_pair" CHECK (("door_command_receipts"."response_status" is null) = ("door_command_receipts"."response_body" is null))
);
--> statement-breakpoint
CREATE TABLE "ticket_check_ins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"ticket_id" uuid NOT NULL,
	"checked_in_at" timestamp with time zone NOT NULL,
	"checked_in_by_user_id" uuid NOT NULL,
	"undone_at" timestamp with time zone,
	"undone_by_user_id" uuid,
	CONSTRAINT "ticket_check_ins_undo_attribution" CHECK (("ticket_check_ins"."undone_at" is null) = ("ticket_check_ins"."undone_by_user_id" is null)),
	CONSTRAINT "ticket_check_ins_undo_order" CHECK ("ticket_check_ins"."undone_at" >= "ticket_check_ins"."checked_in_at")
);
--> statement-breakpoint
ALTER TABLE "tickets" DROP CONSTRAINT "tickets_check_in_attribution";--> statement-breakpoint
ALTER TABLE "tickets" DROP CONSTRAINT "tickets_checked_in_by_user_id_staff_actors_id_fk";
--> statement-breakpoint
ALTER TABLE "door_command_receipts" ADD CONSTRAINT "door_command_receipts_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "door_command_receipts" ADD CONSTRAINT "door_command_receipts_actor_id_staff_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."staff_actors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "door_command_receipts" ADD CONSTRAINT "door_command_receipts_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_check_ins" ADD CONSTRAINT "ticket_check_ins_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_check_ins" ADD CONSTRAINT "ticket_check_ins_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_check_ins" ADD CONSTRAINT "ticket_check_ins_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_check_ins" ADD CONSTRAINT "ticket_check_ins_checked_in_by_user_id_staff_actors_id_fk" FOREIGN KEY ("checked_in_by_user_id") REFERENCES "public"."staff_actors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_check_ins" ADD CONSTRAINT "ticket_check_ins_undone_by_user_id_staff_actors_id_fk" FOREIGN KEY ("undone_by_user_id") REFERENCES "public"."staff_actors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ticket_check_ins_active_ticket_unique" ON "ticket_check_ins" USING btree ("ticket_id") WHERE "ticket_check_ins"."undone_at" is null;--> statement-breakpoint
CREATE INDEX "ticket_check_ins_booking_idx" ON "ticket_check_ins" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "ticket_check_ins_event_idx" ON "ticket_check_ins" USING btree ("event_id");--> statement-breakpoint
ALTER TABLE "tickets" DROP COLUMN "checked_in_at";--> statement-breakpoint
ALTER TABLE "tickets" DROP COLUMN "checked_in_by_user_id";