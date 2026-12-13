import { headerBlock } from "./header-block";
import type { PreviewReportBody, ReportPreviewDto } from "@starterkit/shared/contracts/reports";
import { isSuperadmin } from "@starterkit/shared/permissions";
import { REPORT_LIMITS as L } from "@starterkit/shared/reports";
import { appDate } from "@starterkit/ui/lib/format";
import { ApiError } from "../../kernel/errors";
import { currentMutationActor, type Ctx } from "../auth";
import { spaceAccessOf, withSpace } from "../spaces";
import { compileReport, fillReportTokens, type RenderedRow } from "./cells";
import { ReportProblem } from "./fields";
import { compareGroups, reportLines } from "./lines";
import { datasetFor } from "./registry";
import { templateRow, versionRow } from "./service";

export async function previewReport(ctx: Ctx, id: string, versionId: string, b: PreviewReportBody): Promise<ReportPreviewDto> {
  const scope = { spaceId: ctx.space!.id, userId: ctx.user.id };
  const source = await withSpace({ spaceIds: [scope.spaceId], userId: scope.userId }, async tx => {
    const actor = await currentMutationActor(tx, ctx, null, "request");
    const access = await spaceAccessOf(tx, scope.userId, scope.spaceId);
    const can = (permission: string) => isSuperadmin(actor.user.roles) || access.can.has(permission);
    if (!can("report.view") || (b.spec && !can("report.edit"))) throw new ApiError("forbidden");
    const template = await templateRow(tx, ctx, id);
    const version = await versionRow(tx, template, versionId);
    if (b.revision !== undefined && b.revision !== version.revision) throw new ApiError("invalid_state", "Reload the latest revision before previewing.");
    const spec = b.spec ?? version.spec;
    if (spec.output.masking === "full" && !can("report.download_full")) throw new ApiError("forbidden");
    const provider = datasetFor(spec.dataset.key, spec.dataset.version);
    const dto: ReportPreviewDto = { revision: version.revision, sample: true, masking: spec.output.masking, scanned: 0,
      columns: spec.columns.map(({ id, header }) => ({ id, header })), rows: [], lines: [], problems: [] };
    if (!provider) { dto.problems.push({ path: "dataset", message: "Select an available dataset version." }); return { dto }; }
    if (!await provider.authorize(tx, scope) || !await provider.authorizeArtifact(tx, scope, { policyVersion: 1, datasetVersion: provider.version })) {
      throw new ApiError("forbidden");
    }
    const report = compileReport(spec, provider.fields);
    if (!report.ok) { dto.problems = report.problems; return { dto }; }
    const boundary = await provider.boundary(tx, scope);
    const page = await provider.read(tx, scope, boundary, null, L.previewScan);
    if (page.rows.length > L.previewScan) throw new ApiError("internal");
    dto.scanned = page.rows.length;
    return { dto, report, page, context: { name: template.name, date: appDate(Date.parse(boundary.capturedAt)), parameters: b.parameters, sample: true } };
  });
  const { dto, report, page, context } = source;
  if (!report || !page || !context) return dto;
  try {
    fillReportTokens(report.spec.output.filename, context, "output.filename");
    const rows: RenderedRow[] = [];
    const header = headerBlock(report);
    for (const r of page.rows) {
      if (!report.matches(r.values)) continue;
      header.accept(r.values);
      rows.push(report.renderRow(r.values, rows.length + 1));
      if (rows.length === L.previewRows) break;
    }
    rows.sort(compareGroups);
    const engine = reportLines(report, context, header);
    dto.lines = [...engine.start(), ...rows.flatMap(row => engine.row(row)), ...engine.finish()];
    if (!report.spec.totals.summaryOnly) dto.rows = rows;
  } catch (e) {
    if (!(e instanceof ReportProblem)) throw e;
    dto.problems.push({ path: e.path, message: e.message });
  }
  return dto;
}
