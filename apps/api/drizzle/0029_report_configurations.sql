CREATE TABLE "report_configurations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"space_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"name" text NOT NULL,
	"masking" text NOT NULL,
	"parameters_enc" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_configurations_masking" CHECK ("report_configurations"."masking" in ('masked','full'))
);
--> statement-breakpoint
ALTER TABLE "report_files" ADD COLUMN "parameters_enc" text;--> statement-breakpoint
ALTER TABLE "report_configurations" ADD CONSTRAINT "report_configurations_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_configurations" ADD CONSTRAINT "report_configurations_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_configurations" ADD CONSTRAINT "report_configurations_space_id_template_id_report_templates_space_id_id_fk" FOREIGN KEY ("space_id","template_id") REFERENCES "report_templates"("space_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_configurations_owner_name" ON "report_configurations" USING btree ("space_id","owner_id",lower("name"),"id");
--> statement-breakpoint
SELECT enable_space_rls('report_configurations');
