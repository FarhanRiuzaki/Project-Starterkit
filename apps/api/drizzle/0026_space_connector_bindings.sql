CREATE TABLE "connector_space_bindings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"space_id" uuid NOT NULL,
	"connector_id" uuid NOT NULL,
	"operation_keys" jsonb NOT NULL,
	"environments" jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "connector_space_bindings_space_id_connector_id_unique" UNIQUE("space_id","connector_id"),
	CONSTRAINT "connector_space_bindings_space_id_id_unique" UNIQUE("space_id","id")
);
--> statement-breakpoint
ALTER TABLE "connector_calls" ADD COLUMN "space_id" uuid;--> statement-breakpoint
ALTER TABLE "connector_calls" ADD COLUMN "mapping_id" uuid;--> statement-breakpoint
ALTER TABLE "connector_calls" ADD COLUMN "mapping_version_id" uuid;--> statement-breakpoint
ALTER TABLE "connector_calls" ADD COLUMN "execution_id" uuid;--> statement-breakpoint
ALTER TABLE "connector_space_bindings" ADD CONSTRAINT "connector_space_bindings_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_space_bindings" ADD CONSTRAINT "connector_space_bindings_connector_id_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "connectors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_calls" ADD CONSTRAINT "connector_calls_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "connector_calls_space_started" ON "connector_calls" USING btree ("space_id","started_at");--> statement-breakpoint
ALTER TABLE "connector_calls" ADD CONSTRAINT "connector_calls_scope_complete" CHECK (num_nonnulls("connector_calls"."space_id", "connector_calls"."mapping_id", "connector_calls"."mapping_version_id", "connector_calls"."execution_id") in (0,4));
--> statement-breakpoint
SELECT enable_space_rls('connector_space_bindings');
--> statement-breakpoint
ALTER TABLE connector_calls ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE connector_calls FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY connector_calls_space_or_global ON connector_calls USING (space_or_global(space_id)) WITH CHECK (space_or_global(space_id));
