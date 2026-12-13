import { CreateReportConfigurationBody, ReportConfigurationListQuery, RunReportConfigurationBody } from "@starterkit/shared/contracts/reports";
import { configurationPage, createConfiguration, removeConfiguration } from "./configurations";
import { Elysia } from "elysia";
import { CreateReportDestinationBody, ReportDestinationListQuery, ReportSendListQuery, SendReportBody, UpdateReportDestinationBody } from "@starterkit/shared/contracts/reports";
import { changeDestination, createDestination, destinationPage } from "./destinations";
import { checkDelivery, createSend, sendPage } from "./sends";
import { CreateReportTemplateBody, GenerateReportBody, SampleReportBody, ReportFileListQuery, PreviewReportBody, ReportDatasetListQuery, ReportRevisionBody, ReportTemplateListQuery, SaveReportVersionBody, UpdateReportTemplateBody } from "@starterkit/shared/contracts/reports";
import { body, idParam } from "../../kernel/parse";
import { guard } from "../auth";
import { createReportFile, generateConfiguration, downloadReport, reportFileDetail, reportFilePage } from "./files";
import { previewReport } from "./preview";
import { activateVersion, archiveTemplate, createTemplate, datasetPage, discardVersion, newDraft, reportVersion, saveVersion, templateDetail, templatePage } from "./service";

export const reportsController = () => new Elysia().use(guard)
  .get("/v1/spaces/:spaceId/reports/configurations", ({ ctx, query }) => configurationPage(ctx, query),
    { query: ReportConfigurationListQuery, guard: { space: "report.view" } })
  .post("/v1/spaces/:spaceId/reports/configurations", async c => {
    const result = await createConfiguration(c.ctx, await body(c, CreateReportConfigurationBody));
    c.set.status = 201;
    return result;
  }, { guard: { space: "report.generate" } })
  .post("/v1/spaces/:spaceId/reports/configurations/:id/files", async c => {
    const input = await body(c, RunReportConfigurationBody);
    const file = await generateConfiguration(c.ctx, idParam(c.params.id, "saved report"), input.idempotencyKey);
    c.set.status = 202;
    return file;
  }, { guard: { space: "report.generate" } })
  .delete("/v1/spaces/:spaceId/reports/configurations/:id", c => removeConfiguration(c.ctx, idParam(c.params.id, "saved report")),
    { guard: { space: "report.generate" } })
  .get("/v1/spaces/:spaceId/reports/destinations", ({ctx,query}) => destinationPage(ctx,query,true),
    { query:ReportDestinationListQuery, guard: { space: "report.destination_manage", requireApp: "integration.manage" } })
  .get("/v1/spaces/:spaceId/reports/destination-choices", ({ctx,query}) => destinationPage(ctx,query,false),
    { query:ReportDestinationListQuery, guard: { space: "report.deliver" } })
  .post("/v1/spaces/:spaceId/reports/destinations", async c => {
    const result = await createDestination(c.ctx,await body(c,CreateReportDestinationBody));
    c.set.status = 201; return result;
  }, { guard: { space: "report.destination_manage", requireApp: "integration.manage" } })
  .patch("/v1/spaces/:spaceId/reports/destinations/:id", async c => {
    const input = await body(c,UpdateReportDestinationBody);
    return changeDestination(c.ctx,idParam(c.params.id,"destination"),input);
  }, { guard: { space: "report.destination_manage", requireApp: "integration.manage" } })
  .delete("/v1/spaces/:spaceId/reports/destinations/:id", c => changeDestination(c.ctx,idParam(c.params.id,"destination")),
    { guard: { space: "report.destination_manage", requireApp: "integration.manage" } })
  .post("/v1/spaces/:spaceId/reports/files/:id/send", async c => {
    const input = await body(c,SendReportBody);
    const result = await createSend(c.ctx,idParam(c.params.id,"report file"),input);
    c.set.status = 202; return result;
  }, { guard: { space: "report.deliver" } })
  .get("/v1/spaces/:spaceId/reports/sends", ({ctx,query}) => sendPage(ctx,query),
    { query:ReportSendListQuery, guard: { space: "report.deliver" } })
  .post("/v1/spaces/:spaceId/reports/sends/:id/check", async c => {
    const result = await checkDelivery(c.ctx,idParam(c.params.id,"report send"));
    c.set.status = 202; return result;
  }, { guard: { space: "report.deliver" } })
  .post("/v1/spaces/:spaceId/reports/files", async c => {
    const f = await createReportFile(c.ctx, await body(c, GenerateReportBody));
    c.set.status = 202;
    return f;
  }, { guard: { space: "report.generate" } })
  .post("/v1/spaces/:spaceId/reports/templates/:id/versions/:versionId/sample", async c => {
    const input = await body(c, SampleReportBody);
    const f = await createReportFile(c.ctx, { ...input, templateId: idParam(c.params.id, "template"), versionId: idParam(c.params.versionId, "version") });
    c.set.status = 202;
    return f;
  }, { guard: { space: "report.edit" } })
  .get("/v1/spaces/:spaceId/reports/files", ({ ctx, query }) => reportFilePage(ctx, query),
    { query: ReportFileListQuery, guard: { space: "report.view" } })
  .get("/v1/spaces/:spaceId/reports/files/:id", ({ ctx, params }) => reportFileDetail(ctx, idParam(params.id, "report file")), { guard: { space: "report.view" } })
  .get("/v1/spaces/:spaceId/reports/files/:id/download", ({ ctx, params }) => downloadReport(ctx, idParam(params.id, "report file")), { guard: { space: "report.download" } })
  .get("/v1/spaces/:spaceId/reports/datasets", ({ ctx, query }) => datasetPage(ctx, query),
    { query: ReportDatasetListQuery, guard: { space: "report.view" } })
  .get("/v1/spaces/:spaceId/reports/templates", ({ ctx, query }) => templatePage(ctx, query),
    { query: ReportTemplateListQuery, guard: { space: "report.view" } })
  .post("/v1/spaces/:spaceId/reports/templates", async c => {
    const result = await createTemplate(c.ctx, await body(c, CreateReportTemplateBody));
    c.set.status = 201;
    return result;
  }, { guard: { space: "report.edit" } })
  .get("/v1/spaces/:spaceId/reports/templates/:id", ({ ctx, params }) => templateDetail(ctx, idParam(params.id, "template")), { guard: { space: "report.view" } })
  .patch("/v1/spaces/:spaceId/reports/templates/:id", async c => {
    const b = await body(c, UpdateReportTemplateBody);
    return archiveTemplate(c.ctx, idParam(c.params.id, "template"), b.archived);
  }, { guard: { space: "report.edit" } })
  .post("/v1/spaces/:spaceId/reports/templates/:id/draft", ({ ctx, params }) => newDraft(ctx, idParam(params.id, "template")), { guard: { space: "report.edit" } })
  .get("/v1/spaces/:spaceId/reports/templates/:id/versions/:versionId", ({ ctx, params }) =>
    reportVersion(ctx, idParam(params.id, "template"), idParam(params.versionId, "version")), { guard: { space: "report.view" } })
  .patch("/v1/spaces/:spaceId/reports/templates/:id/versions/:versionId", async c => {
    const b = await body(c, SaveReportVersionBody);
    return saveVersion(c.ctx, idParam(c.params.id, "template"), idParam(c.params.versionId, "version"), b);
  }, { guard: { space: "report.edit" } })
  .post("/v1/spaces/:spaceId/reports/templates/:id/versions/:versionId/preview", async c => {
    const b = await body(c, PreviewReportBody);
    return previewReport(c.ctx, idParam(c.params.id, "template"), idParam(c.params.versionId, "version"), b);
  }, { guard: { space: "report.view" } })
  .post("/v1/spaces/:spaceId/reports/templates/:id/versions/:versionId/activate", async c => {
    const b = await body(c, ReportRevisionBody);
    return activateVersion(c.ctx, idParam(c.params.id, "template"), idParam(c.params.versionId, "version"), b.revision);
  }, { guard: { space: "report.edit" } })
  .delete("/v1/spaces/:spaceId/reports/templates/:id/versions/:versionId", async c => {
    const b = await body(c, ReportRevisionBody);
    return discardVersion(c.ctx, idParam(c.params.id, "template"), idParam(c.params.versionId, "version"), b.revision);
  }, { guard: { space: "report.edit" } });
