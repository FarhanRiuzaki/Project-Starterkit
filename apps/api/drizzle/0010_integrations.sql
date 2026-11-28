CREATE TABLE "connector_calls" (
	"id" uuid PRIMARY KEY NOT NULL,
	"connector_id" uuid NOT NULL,
	"connector_version" integer,
	"environment" text NOT NULL,
	"operation_key" text,
	"method" text NOT NULL,
	"host" text NOT NULL,
	"path" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"duration_ms" integer NOT NULL,
	"attempt" smallint DEFAULT 1 NOT NULL,
	"outcome" text NOT NULL,
	"http_status" smallint,
	"code" text,
	"message" text,
	"external_id" text,
	"request_masked" jsonb,
	"response_masked" jsonb,
	"full_enc" text,
	"origin" jsonb NOT NULL,
	"actor_id" uuid,
	"on_behalf_of" uuid,
	CONSTRAINT "connector_calls_outcome_check" CHECK ("connector_calls"."outcome" in ('ok', 'rejected', 'timeout', 'not_sent'))
);
--> statement-breakpoint
CREATE TABLE "connector_circuits" (
	"connector_id" uuid NOT NULL,
	"environment" text NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"open_until" timestamp with time zone,
	CONSTRAINT "connector_circuits_pkey" PRIMARY KEY("connector_id","environment")
);
--> statement-breakpoint
CREATE TABLE "connector_external_ids" (
	"connector_id" uuid NOT NULL,
	"day" date NOT NULL,
	"n" bigint NOT NULL,
	CONSTRAINT "connector_external_ids_pkey" PRIMARY KEY("connector_id","day")
);
--> statement-breakpoint
CREATE TABLE "connector_secrets" (
	"connector_id" uuid NOT NULL,
	"environment" text NOT NULL,
	"secret_enc" text NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_secrets_pkey" PRIMARY KEY("connector_id","environment")
);
--> statement-breakpoint
CREATE TABLE "connector_tokens" (
	"connector_id" uuid NOT NULL,
	"environment" text NOT NULL,
	"token_enc" text NOT NULL,
	"fingerprint" text DEFAULT '' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "connector_tokens_pkey" PRIMARY KEY("connector_id","environment")
);
--> statement-breakpoint
CREATE TABLE "connector_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"connector_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"spec" jsonb NOT NULL,
	"maker_id" uuid,
	"submitted_by" uuid,
	"submitted_at" timestamp with time zone,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"review_comment" text,
	"override_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_versions_status_check" CHECK (status in ('draft', 'in_review', 'published', 'retired'))
);
--> statement-breakpoint
CREATE TABLE "connectors" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"disabled_at" timestamp with time zone,
	"disabled_reason" text,
	"disabled_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "connector_calls" ADD CONSTRAINT "connector_calls_connector_id_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "connectors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_circuits" ADD CONSTRAINT "connector_circuits_connector_id_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "connectors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_external_ids" ADD CONSTRAINT "connector_external_ids_connector_id_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "connectors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_secrets" ADD CONSTRAINT "connector_secrets_connector_id_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "connectors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_tokens" ADD CONSTRAINT "connector_tokens_connector_id_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "connectors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_versions" ADD CONSTRAINT "connector_versions_connector_id_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "connectors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "connector_calls_started" ON "connector_calls" USING btree ("started_at" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "connector_calls_connector" ON "connector_calls" USING btree ("connector_id","started_at");--> statement-breakpoint
CREATE INDEX "connector_calls_full_purge" ON "connector_calls" USING btree ("started_at") WHERE "connector_calls"."full_enc" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "connector_versions_one_open" ON "connector_versions" USING btree ("connector_id") WHERE "connector_versions"."status" in ('draft', 'in_review');--> statement-breakpoint
CREATE UNIQUE INDEX "connector_versions_one_published" ON "connector_versions" USING btree ("connector_id") WHERE "connector_versions"."status" = 'published';--> statement-breakpoint
CREATE UNIQUE INDEX "connector_versions_version" ON "connector_versions" USING btree ("connector_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "connectors_name" ON "connectors" USING btree (lower("name"));