CREATE TABLE "connector_secret_changes" (
	"connector_id" uuid NOT NULL,
	"environment" text NOT NULL,
	"secret_enc" text NOT NULL,
	"replaced" jsonb NOT NULL,
	"maker_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_secret_changes_pkey" PRIMARY KEY("connector_id","environment")
);
--> statement-breakpoint
ALTER TABLE "connector_secret_changes" ADD CONSTRAINT "connector_secret_changes_connector_id_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "connectors"("id") ON DELETE cascade ON UPDATE no action;