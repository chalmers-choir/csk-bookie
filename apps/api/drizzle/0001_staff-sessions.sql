CREATE TABLE "staff_event_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "staff_event_grant_actor_event_unique" UNIQUE("actor_id","event_id")
);
--> statement-breakpoint
CREATE TABLE "staff_sessions" (
	"token_digest" text PRIMARY KEY NOT NULL,
	"actor_id" uuid NOT NULL,
	"grant_id" uuid,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "staff_event_grants" ADD CONSTRAINT "staff_event_grants_actor_id_staff_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."staff_actors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_event_grants" ADD CONSTRAINT "staff_event_grants_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_sessions" ADD CONSTRAINT "staff_sessions_actor_id_staff_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."staff_actors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_sessions" ADD CONSTRAINT "staff_sessions_grant_id_staff_event_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."staff_event_grants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "staff_sessions_grant_idx" ON "staff_sessions" USING btree ("grant_id");