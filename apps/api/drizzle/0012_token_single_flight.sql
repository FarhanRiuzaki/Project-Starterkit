ALTER TABLE "connector_tokens" ALTER COLUMN "token_enc" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "connector_tokens" ALTER COLUMN "expires_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "connector_tokens" ADD COLUMN "refreshed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "connector_tokens" ADD COLUMN "refreshing_until" timestamp with time zone;