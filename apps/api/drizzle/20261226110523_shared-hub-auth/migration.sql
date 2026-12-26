CREATE TABLE "hub_login_transactions" (
	"digest" text PRIMARY KEY,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hub_logout_events" (
	"issuer" text,
	"jti" text,
	"subject" text,
	"hub_session_id" text,
	"issued_at" timestamp with time zone NOT NULL,
	CONSTRAINT "hub_logout_events_pkey" PRIMARY KEY("issuer","jti")
);
--> statement-breakpoint
ALTER TABLE "hub_sign_in_codes" ADD COLUMN "hub_session_id" text;--> statement-breakpoint
ALTER TABLE "hub_sign_in_codes" ADD COLUMN "hub_authenticated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "staff_sessions" ADD COLUMN "hub_session_id" text;--> statement-breakpoint
ALTER TABLE "staff_sessions" ADD COLUMN "hub_authenticated_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "hub_login_transactions_expiry_idx" ON "hub_login_transactions" ("expires_at");--> statement-breakpoint
CREATE INDEX "hub_logout_events_issuer_issued_idx" ON "hub_logout_events" ("issuer","issued_at");