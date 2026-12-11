CREATE TABLE "report_files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"space_id" uuid NOT NULL,
	"requester_id" uuid NOT NULL,
	"version_id" uuid,
	"version_snapshot" jsonb NOT NULL,
	"dataset_key" text NOT NULL,
	"dataset_version" integer NOT NULL,
	"boundary" jsonb,
	"policy_version" integer NOT NULL,
	"policy_context" jsonb NOT NULL,
	"masking" text NOT NULL,
	"parameters" jsonb NOT NULL,
	"sample" boolean DEFAULT false NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"idempotency_key" text NOT NULL,
	"attempt" uuid,
	"heartbeat_at" timestamp with time zone,
	"scanned" integer DEFAULT 0 NOT NULL,
	"detail_rows" integer DEFAULT 0 NOT NULL,
	"bytes" integer DEFAULT 0 NOT NULL,
	"checksum" text,
	"relative_path" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "report_files_space_id_id_unique" UNIQUE("space_id","id"),
	CONSTRAINT "report_files_space_id_requester_id_idempotency_key_unique" UNIQUE("space_id","requester_id","idempotency_key"),
	CONSTRAINT "report_files_state" CHECK ("report_files"."state" in ('queued','running','ready','failed','expired')),
	CONSTRAINT "report_files_masking" CHECK ("report_files"."masking" in ('masked','full'))
);
--> statement-breakpoint
CREATE TABLE "report_templates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"space_id" uuid NOT NULL,
	"name" text NOT NULL,
	"dataset_key" text NOT NULL,
	"dataset_version" integer NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"next_version" integer DEFAULT 2 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_templates_space_id_id_unique" UNIQUE("space_id","id")
);
--> statement-breakpoint
CREATE TABLE "report_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"space_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"spec" jsonb NOT NULL,
	"spec_hash" text NOT NULL,
	"maker" uuid,
	"activated_at" timestamp with time zone,
	CONSTRAINT "report_versions_space_id_id_unique" UNIQUE("space_id","id"),
	CONSTRAINT "report_versions_space_id_template_id_version_unique" UNIQUE("space_id","template_id","version"),
	CONSTRAINT "report_versions_status" CHECK ("report_versions"."status" in ('draft','active','retired')),
	CONSTRAINT "report_versions_numbers" CHECK ("report_versions"."revision" > 0 and "report_versions"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "report_work_rows" (
	"space_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"attempt" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"source_id" text NOT NULL,
	"values" jsonb NOT NULL,
	"group_key" text[] NOT NULL,
	CONSTRAINT "report_work_rows_space_id_file_id_attempt_ordinal_pk" PRIMARY KEY("space_id","file_id","attempt","ordinal"),
	CONSTRAINT "report_work_rows_space_id_file_id_attempt_source_id_unique" UNIQUE("space_id","file_id","attempt","source_id")
);
--> statement-breakpoint
ALTER TABLE "report_files" ADD CONSTRAINT "report_files_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_files" ADD CONSTRAINT "report_files_requester_id_users_id_fk" FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_files" ADD CONSTRAINT "report_files_space_id_version_id_report_versions_space_id_id_fk" FOREIGN KEY ("space_id","version_id") REFERENCES "report_versions"("space_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_templates" ADD CONSTRAINT "report_templates_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_versions" ADD CONSTRAINT "report_versions_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_versions" ADD CONSTRAINT "report_versions_maker_users_id_fk" FOREIGN KEY ("maker") REFERENCES "users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_versions" ADD CONSTRAINT "report_versions_space_id_template_id_report_templates_space_id_id_fk" FOREIGN KEY ("space_id","template_id") REFERENCES "report_templates"("space_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_work_rows" ADD CONSTRAINT "report_work_rows_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_work_rows" ADD CONSTRAINT "report_work_rows_space_id_file_id_report_files_space_id_id_fk" FOREIGN KEY ("space_id","file_id") REFERENCES "report_files"("space_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_files_expiry" ON "report_files" USING btree ("space_id","expires_at");--> statement-breakpoint
CREATE INDEX "report_templates_space_name" ON "report_templates" USING btree ("space_id",lower("name"),"id");--> statement-breakpoint
CREATE UNIQUE INDEX "report_versions_one_draft" ON "report_versions" USING btree ("template_id") WHERE "report_versions"."status" = 'draft';--> statement-breakpoint
CREATE UNIQUE INDEX "report_versions_one_active" ON "report_versions" USING btree ("template_id") WHERE "report_versions"."status" = 'active';--> statement-breakpoint
CREATE INDEX "report_work_rows_render_order" ON "report_work_rows" USING btree ("space_id","file_id","attempt","group_key","ordinal");