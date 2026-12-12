CREATE TABLE "report_storage_binding" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"volume_id" uuid NOT NULL,
	CONSTRAINT "report_storage_singleton" CHECK ("report_storage_binding"."singleton" is true)
);
