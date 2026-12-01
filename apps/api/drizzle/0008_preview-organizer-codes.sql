CREATE TABLE "preview_organizer_codes" (
	"digest" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "preview_organizer_codes_expires_at_idx" ON "preview_organizer_codes" USING btree ("expires_at");