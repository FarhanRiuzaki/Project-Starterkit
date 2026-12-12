ALTER TABLE "mapping_executions" ADD COLUMN "attempt_id" uuid;--> statement-breakpoint
ALTER TABLE "mapping_executions" ADD COLUMN "check_after" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
CREATE INDEX "mapping_executions_pending_checks" ON "mapping_executions" USING btree ("space_id","check_after","id") WHERE "mapping_executions"."status" in ('queued','running');