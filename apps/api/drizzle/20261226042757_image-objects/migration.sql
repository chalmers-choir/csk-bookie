CREATE TABLE "image_objects" (
	"id" uuid PRIMARY KEY,
	"state" text NOT NULL,
	"retire_at" timestamp with time zone
);
