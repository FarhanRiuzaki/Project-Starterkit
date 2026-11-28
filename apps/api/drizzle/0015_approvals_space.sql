ALTER TABLE "approval_decisions" ADD COLUMN "space_id" uuid;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD COLUMN "space_id" uuid;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE no action ON UPDATE no action;