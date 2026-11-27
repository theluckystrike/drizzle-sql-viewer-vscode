CREATE TABLE IF NOT EXISTS "audit_logs" (
  "id" serial PRIMARY KEY NOT NULL,
  "actor_id" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "tenant_id" text NOT NULL;
--> statement-breakpoint
DROP TABLE "legacy_sessions";
--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "temp_token";
--> statement-breakpoint
TRUNCATE TABLE "scratch_cache";
