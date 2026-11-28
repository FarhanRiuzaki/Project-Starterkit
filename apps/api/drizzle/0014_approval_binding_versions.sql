CREATE TABLE "approval_binding_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"module" text NOT NULL,
	"kind" text NOT NULL,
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
	CONSTRAINT "approval_binding_versions_status_check" CHECK ("approval_binding_versions"."status" in ('draft', 'in_review', 'published', 'retired'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "approval_binding_versions_one_open" ON "approval_binding_versions" USING btree ("module","kind") WHERE "approval_binding_versions"."status" in ('draft', 'in_review');--> statement-breakpoint
CREATE UNIQUE INDEX "approval_binding_versions_one_published" ON "approval_binding_versions" USING btree ("module","kind") WHERE "approval_binding_versions"."status" = 'published';--> statement-breakpoint
CREATE UNIQUE INDEX "approval_binding_versions_version" ON "approval_binding_versions" USING btree ("module","kind","version");