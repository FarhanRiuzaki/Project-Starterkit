DROP INDEX "report_work_rows_render_order";--> statement-breakpoint
ALTER TABLE "report_work_rows" ADD COLUMN "render_ordinal" integer;--> statement-breakpoint
CREATE INDEX "report_work_rows_render_rank" ON "report_work_rows" USING btree ("space_id","file_id","attempt","render_ordinal");