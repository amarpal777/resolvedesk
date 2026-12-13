ALTER TABLE "notifications" ADD COLUMN "internal" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "notifications" SET "internal" = true
WHERE "message" IN ('New internal ticket note', 'Resolution SLA breached');
