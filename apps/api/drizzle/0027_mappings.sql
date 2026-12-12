CREATE TABLE "mapping_executions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"space_id" uuid NOT NULL,
	"mapping_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"subject_id" text NOT NULL,
	"environment" text NOT NULL,
	"test" boolean NOT NULL,
	"origin" jsonb NOT NULL,
	"idempotency_key" text NOT NULL,
	"input_hash" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"operation_call_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "mapping_executions_mapping_id_actor_id_idempotency_key_unique" UNIQUE("mapping_id","actor_id","idempotency_key"),
	CONSTRAINT "mapping_executions_operation_call_id_unique" UNIQUE("operation_call_id"),
	CONSTRAINT "mapping_executions_status" CHECK ("mapping_executions"."status" in ('queued','running','succeeded','failed','unknown')),
	CONSTRAINT "mapping_executions_env" CHECK ("mapping_executions"."environment" in ('dev','prod'))
);
--> statement-breakpoint
CREATE TABLE "mapping_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"space_id" uuid NOT NULL,
	"mapping_id" uuid NOT NULL,
	"binding_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"spec" jsonb NOT NULL,
	"spec_hash" text NOT NULL,
	"maker_id" uuid NOT NULL,
	"submitted_by" uuid,
	"submitted_at" timestamp with time zone,
	"review_subject" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"review_comment" text,
	"override_reason" text,
	CONSTRAINT "mapping_versions_space_id_mapping_id_id_unique" UNIQUE("space_id","mapping_id","id"),
	CONSTRAINT "mapping_versions_mapping_id_version_unique" UNIQUE("mapping_id","version"),
	CONSTRAINT "mapping_versions_status" CHECK ("mapping_versions"."status" in ('draft','in_review','published','retired'))
);
--> statement-breakpoint
CREATE TABLE "mappings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"space_id" uuid NOT NULL,
	"name" text NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"next_version" integer DEFAULT 2 NOT NULL,
	CONSTRAINT "mappings_space_id_id_unique" UNIQUE("space_id","id")
);
--> statement-breakpoint
ALTER TABLE "mapping_executions" ADD CONSTRAINT "mapping_executions_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mapping_executions" ADD CONSTRAINT "mapping_executions_space_id_mapping_id_version_id_mapping_versions_space_id_mapping_id_id_fk" FOREIGN KEY ("space_id","mapping_id","version_id") REFERENCES "mapping_versions"("space_id","mapping_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mapping_versions" ADD CONSTRAINT "mapping_versions_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mapping_versions" ADD CONSTRAINT "mapping_versions_space_id_mapping_id_mappings_space_id_id_fk" FOREIGN KEY ("space_id","mapping_id") REFERENCES "mappings"("space_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mapping_versions" ADD CONSTRAINT "mapping_versions_space_id_binding_id_connector_space_bindings_space_id_id_fk" FOREIGN KEY ("space_id","binding_id") REFERENCES "connector_space_bindings"("space_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mappings" ADD CONSTRAINT "mappings_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mapping_executions_space_created" ON "mapping_executions" USING btree ("space_id","mapping_id","created_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "mapping_versions_open" ON "mapping_versions" USING btree ("mapping_id") WHERE "mapping_versions"."status" in ('draft','in_review');--> statement-breakpoint
CREATE UNIQUE INDEX "mapping_versions_published" ON "mapping_versions" USING btree ("mapping_id") WHERE "mapping_versions"."status" = 'published';--> statement-breakpoint
CREATE INDEX "mappings_space_name" ON "mappings" USING btree ("space_id","name","id");
--> statement-breakpoint
SELECT enable_space_rls('mappings');
--> statement-breakpoint
SELECT enable_space_rls('mapping_versions');
--> statement-breakpoint
SELECT enable_space_rls('mapping_executions');
