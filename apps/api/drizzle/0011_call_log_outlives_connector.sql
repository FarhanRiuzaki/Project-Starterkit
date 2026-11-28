-- The call log outlives its connector: no foreign key (a connector that goes no longer takes its calls with it), and
-- the connector's name kept on each row. Rows written before get the connector's current name.
ALTER TABLE "connector_calls" DROP CONSTRAINT "connector_calls_connector_id_connectors_id_fk";
--> statement-breakpoint
ALTER TABLE "connector_calls" ADD COLUMN "connector_name" text;
--> statement-breakpoint
UPDATE "connector_calls" AS c SET "connector_name" = k."name" FROM "connectors" AS k WHERE k."id" = c."connector_id";
--> statement-breakpoint
ALTER TABLE "connector_calls" ALTER COLUMN "connector_name" SET NOT NULL;
