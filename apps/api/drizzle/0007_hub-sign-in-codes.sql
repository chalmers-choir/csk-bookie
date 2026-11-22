CREATE TABLE "hub_sign_in_codes" (
	"digest" text PRIMARY KEY NOT NULL,
	"actor_id" uuid NOT NULL,
	"challenge" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ticket_check_ins" DROP CONSTRAINT "ticket_check_ins_undo_order";--> statement-breakpoint
ALTER TABLE "hub_sign_in_codes" ADD CONSTRAINT "hub_sign_in_codes_actor_id_staff_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."staff_actors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hub_sign_in_codes_expires_at_idx" ON "hub_sign_in_codes" USING btree ("expires_at");