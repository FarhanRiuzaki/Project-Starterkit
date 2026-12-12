CREATE TABLE "report_destinations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"space_id" uuid NOT NULL,
	"name" text NOT NULL,
	"host" text NOT NULL,
	"port" integer NOT NULL,
	"directory" text NOT NULL,
	"username" text NOT NULL,
	"fingerprint" text NOT NULL,
	"secret_enc" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL,
	CONSTRAINT "report_destinations_space_id_id_unique" UNIQUE("space_id","id")
);
--> statement-breakpoint
CREATE TABLE "report_sends" (
	"id" uuid PRIMARY KEY NOT NULL,
	"space_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"destination_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"actor_name" text NOT NULL,
	"endpoint" jsonb NOT NULL,
	"filename" text NOT NULL,
	"checksum" text NOT NULL,
	"file_attempt" uuid NOT NULL,
	"bytes" integer NOT NULL,
	"idempotency_key" text NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"attempt" uuid,
	"lease_until" timestamp with time zone,
	"due_at" timestamp with time zone,
	"phase" text DEFAULT 'upload' NOT NULL,
	"detail" text,
	"checked_at" timestamp with time zone,
	"check_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_sends_space_id_actor_id_idempotency_key_unique" UNIQUE("space_id","actor_id","idempotency_key"),
	CONSTRAINT "report_sends_state" CHECK ("report_sends"."state" in ('queued','sending','sent','failed','unknown'))
);
--> statement-breakpoint
ALTER TABLE "report_destinations" ADD CONSTRAINT "report_destinations_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_sends" ADD CONSTRAINT "report_sends_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_sends" ADD CONSTRAINT "report_sends_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_sends" ADD CONSTRAINT "report_sends_space_id_file_id_report_files_space_id_id_fk" FOREIGN KEY ("space_id","file_id") REFERENCES "report_files"("space_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_sends" ADD CONSTRAINT "report_sends_space_id_destination_id_report_destinations_space_id_id_fk" FOREIGN KEY ("space_id","destination_id") REFERENCES "report_destinations"("space_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_destinations_space_name" ON "report_destinations" USING btree ("space_id","name","id");--> statement-breakpoint
CREATE INDEX "report_sends_space_created" ON "report_sends" USING btree ("space_id","created_at","id");
--> statement-breakpoint
SELECT enable_space_rls('report_destinations');
--> statement-breakpoint
SELECT enable_space_rls('report_sends');
