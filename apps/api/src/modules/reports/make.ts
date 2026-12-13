import { openParameters } from "./report-parameters";
import { and, eq, gt, sql } from "drizzle-orm";
import { finished } from "node:stream/promises";
import type { ReportLine } from "@starterkit/shared/contracts/reports";
import { REPORT_LIMITS as L } from "@starterkit/shared/reports";
import { appDate } from "@starterkit/ui/lib/format";
import type { InTx, Tx } from "../../kernel/db";
import { enqueue, QUEUES } from "../../kernel/jobs";
import { ApiError } from "../../kernel/errors";
import { specHash } from "../../kernel/versions";
import { spaces, withSpace } from "../spaces";
import { compileReport, type CompiledReport } from "./cells";
import { fileProvider, reportAccess, type FileRow } from "./file-access";
import { ReportProblem } from "./fields";
import { headerBlock } from "./header-block";
import { reportLines } from "./lines";
import type { DatasetProvider } from "./registry";
import { notifyReport } from "./notifications";
import { reportFiles as files, reportTemplates, reportWorkRows as rows } from "./schema";
import { ArtifactLimit, newArtifact, removeArtifact } from "./storage";
import { boundVolume, VolumeUnavailable, type ReportVolume } from "./volume";
import { writeCsvLines } from "./write-csv";
import { writePdf } from "./write-pdf";
import { writeTxt } from "./write-txt";
import { writeXlsx } from "./write-xlsx";

export const STALE_MS = 60_000;
type Job = { spaceId: string; fileId: string; signal?: AbortSignal };
const filesWhere = (job: Job) => and(eq(files.id, job.fileId), eq(files.spaceId, job.spaceId));
const rowsWhere = (job: Job, attempt?: string) => and(eq(rows.spaceId, job.spaceId), eq(rows.fileId, job.fileId), attempt ? eq(rows.attempt, attempt) : undefined);
const expiredTime = () => new ArtifactLimit("Generation exceeded 10 minutes. Narrow the filters or reduce the columns.");
class Fenced extends Error {}
type Batch = <T>(fn: (tx: InTx, provider: DatasetProvider) => Promise<T>) => Promise<T>;

async function checkSource(tx: InTx, f: FileRow) {
  const scope = { spaceId: f.spaceId, userId: f.requesterId };
  const access = await reportAccess(tx, scope);
  if (!access.can(f.sample ? "report.edit" : "report.generate") || !access.can("report.view") ||
    (f.masking === "full" && !access.can("report.download_full"))) throw new ApiError("forbidden");
  const [space] = await tx.select({ status: spaces.status, templateArchived: reportTemplates.archived }).from(spaces)
    .innerJoin(reportTemplates, and(eq(reportTemplates.spaceId, spaces.id), eq(reportTemplates.id, f.versionSnapshot.templateId)))
    .where(eq(spaces.id, f.spaceId)).for("share");
  if (!space || space.status === "archived") throw new ApiError("space_archived");
  if (space.templateArchived) throw new ArtifactLimit("This template was archived. Restore it before generating a new file.");
  return fileProvider(tx, scope, f);
}

async function stage(job: Job, f: FileRow, report: CompiledReport, batch: Batch, check: () => void) {
  const scope = { spaceId: f.spaceId, userId: f.requesterId }, spec = report.spec;
  const header = headerBlock(report);
  let scanned = 0, matched = 0, stagedBytes = 0, cursor: string | null = null;
  do {
    const next: string | null = await batch(async (tx, provider) => {
      const limit = f.sample ? L.previewScan : L.page;
      const page = await provider.read(tx, scope, f.boundary!, cursor, limit);
      scanned += page.rows.length;
      if (page.rows.length > limit || (page.next !== null && (!page.rows.length || page.next === cursor))) throw new Error("Invalid report provider cursor");
      if (scanned > L.scanned) throw new ArtifactLimit("More than 100,000 records were scanned. Narrow the dataset.");
      let pending: (typeof rows.$inferInsert)[] = [], pendingBytes = 0;
      for (const source of page.rows) {
        check();
        if (!report.matches(source.values)) continue;
        matched++;
        if (matched > L.detailRows || (spec.output.format === "pdf" && matched > L.pdfRows))
          throw new ArtifactLimit(spec.output.format === "pdf" ? "PDF exceeds 5,000 detail rows. Narrow the filters or select another format." : "Report exceeds 100,000 detail rows. Narrow the filters.");
        header.accept(source.values);
        const { cells, groupKey } = report.renderRow(source.values, matched);
        const entry = { spaceId: f.spaceId, fileId: f.id, attempt: f.attempt!, ordinal: matched, sourceId: source.id, groupKey, values: cells,
          renderOrdinal: spec.groups.length ? null : matched };
        const size = Buffer.byteLength(JSON.stringify(entry));
        stagedBytes += size;
        if (stagedBytes > L.stagedBytes) throw new ArtifactLimit("Staged data exceeds 256 MiB. Narrow the filters or reduce the columns.");
        pending.push(entry); pendingBytes += size;
        if (pendingBytes >= 512 * 1024) { await tx.insert(rows).values(pending); pending = []; pendingBytes = 0; }
        if (f.sample && matched === L.previewRows) break;
      }
      if (pending.length) await tx.insert(rows).values(pending);
      await tx.update(files).set({ scanned, detailRows: matched }).where(filesWhere(job));
      return f.sample ? null : page.next;
    });
    cursor = next;
  } while (cursor !== null);
  if (spec.groups.length) await batch(async tx => {
    // Arbitrarily long group strings cannot be btree keys. Rank once on disk; page the small integer index.
    const ranked = tx.$with("ranked").as(tx.select({ ordinal: rows.ordinal,
      rank: sql<number>`row_number() over (order by ${rows.groupKey} collate "C", ${rows.ordinal})::int`.as("rank") })
      .from(rows).where(rowsWhere(job, f.attempt!)));
    await tx.with(ranked).update(rows).set({ renderOrdinal: sql`${ranked.rank}` }).from(ranked)
      .where(and(rowsWhere(job, f.attempt!), eq(rows.ordinal, ranked.ordinal)));
  });
  return header;
}

async function* orderedLines(job: Job, f: FileRow, report: CompiledReport, header: ReturnType<typeof headerBlock>, batch: Batch, check: () => void): AsyncGenerator<ReportLine> {
  const parameters = f.parametersEnc ? openParameters("file", f.spaceId, f.id, f.parametersEnc) : f.parameters;
  const engine = reportLines(report, { name: String(f.policyContext.designName ?? f.policyContext.name),
    date: appDate(Date.parse(f.boundary!.capturedAt)), parameters, sample: f.sample }, header);
  yield* engine.start();
  let last = 0;
  for (;;) {
    const page = await batch(async tx => {
      return tx.select({ rank: rows.renderOrdinal, values: rows.values, groupKey: rows.groupKey }).from(rows)
        .where(and(rowsWhere(job, f.attempt!), gt(rows.renderOrdinal, last))).orderBy(rows.renderOrdinal).limit(L.page);
    });
    for (const r of page) { check(); yield* engine.row({ cells: r.values, masked: report.masked, groupKey: r.groupKey }); }
    if (page.length < L.page) break;
    last = page.at(-1)!.rank!;
  }
  yield* engine.finish();
}

export async function makeReport(on: Tx, job: Job): Promise<void> {
  const scoped = <T>(fn: (tx: InTx) => Promise<T>) => withSpace({ spaceIds: [job.spaceId], userId: null }, fn, on);
  const attempt = Bun.randomUUIDv7(), claim = await scoped(async tx => {
    const [prior] = await tx.select().from(files).where(filesWhere(job)).for("update");
    if (!prior || !["queued", "running"].includes(prior.state) || prior.expiresAt.getTime() <= Date.now()) return;
    if (prior.state === "running" && prior.heartbeatAt && Date.now() - prior.heartbeatAt.getTime() < STALE_MS) return;
    const started = Number(prior.policyContext.startedAt ?? Date.now());
    const [f] = await tx.update(files).set({ attempt, state: "running", heartbeatAt: new Date(), scanned: 0, detailRows: 0,
      policyContext: { ...prior.policyContext, startedAt: started } }).where(filesWhere(job)).returning();
    await tx.delete(rows).where(rowsWhere(job));
    return { f: f!, old: prior.attempt, deadline: started + L.jobMs };
  });
  if (!claim) return;
  const { f, deadline } = claim;
  const stop = new AbortController(), signal = job.signal ? AbortSignal.any([job.signal, stop.signal]) : stop.signal;
  const check = () => { if (Date.now() >= deadline) throw expiredTime(); signal.throwIfAborted(); };
  const timer = setTimeout(() => stop.abort(expiredTime()), Math.max(0, deadline - Date.now()));
  const fence = and(filesWhere(job), eq(files.state, "running"), eq(files.attempt, attempt));
  const batch: Batch = (fn) => scoped(async tx => {
    check();
    const remaining = Math.max(1, deadline - Date.now());
    await tx.select({ timeout: sql`set_config('statement_timeout',
      least(nullif(extract(epoch from current_setting('statement_timeout')::interval) * 1000, 0), ${remaining}::int)::int::text, true)` })
      .from(files).where(filesWhere(job));
    // Template edits lock the template before touching a draft's file references.
    const provider = await checkSource(tx, f);
    const [current] = await tx.update(files).set({ heartbeatAt: new Date() }).where(fence).returning({ expiresAt: files.expiresAt });
    if (!current) throw new Fenced();
    if (current.expiresAt.getTime() <= Date.now()) throw new ArtifactLimit("This report has expired.");
    const value = await fn(tx, provider);
    check();
    return value;
  });
  let ticking = false;
  const pulse = setInterval(() => {
    if (ticking) return;
    ticking = true;
    void batch(async () => {}).catch(e => stop.abort(e)).finally(() => { ticking = false; });
  }, 10_000);
  let artifact: Awaited<ReturnType<typeof newArtifact>> | undefined;
  let volume: ReportVolume | null = null;
  try {
    check();
    volume = await boundVolume(on, true);
    if (!volume) throw new VolumeUnavailable();
    const target = volume;
    if (claim.old) await removeArtifact(target, f.spaceId, f.id, claim.old);
    const report = await batch(async (_tx, provider) => {
      if (!f.boundary || f.datasetKey !== f.versionSnapshot.spec.dataset.key || f.datasetVersion !== f.versionSnapshot.spec.dataset.version ||
        specHash(f.versionSnapshot.spec) !== f.versionSnapshot.specHash) throw new ArtifactLimit("The captured report version is unavailable. Request a new file.");
      const spec = f.versionSnapshot.spec;
      const result = compileReport({ ...spec, output: { ...spec.output, masking: f.masking } }, provider.fields);
      if (!result.ok) throw new ArtifactLimit("The captured report design is invalid. Review its columns and filters.");
      return result;
    });
    const header = await stage(job, f, report, batch, check);
    artifact = await newArtifact(target, f.spaceId, f.id, attempt, signal);
    const writer = { csv: writeCsvLines, xlsx: writeXlsx, txt: writeTxt, pdf: writePdf }[report.spec.output.format];
    await writer({ spec: report.spec, lines: orderedLines(job, f, report, header, batch, check), sink: artifact.sink, signal, deadline });
    if (!artifact.sink.writableEnded) artifact.sink.end();
    await finished(artifact.sink);
    check();
    const metadata = await artifact.publish();
    await batch(async tx => {
      await target.check();
      await tx.update(files).set({ ...metadata, state: "ready", error: null, heartbeatAt: null }).where(fence);
      await tx.delete(rows).where(rowsWhere(job, attempt));
      await notifyReport(tx, f, "ready");
      await target.check();
    });
  } catch (caught) {
    const unavailable = caught instanceof VolumeUnavailable || (!!volume && !await volume.current());
    const e = Date.now() >= deadline ? expiredTime() : signal.aborted ? signal.reason : caught;
    const error = e instanceof ArtifactLimit ? e.message : e instanceof ReportProblem ? e.path + ": " + e.message :
      e instanceof ApiError ? "Access to the report or dataset changed. Check your permissions." : "Generation failed. Check the dataset and report settings, then request a new file.";
    await scoped(async tx => {
      const [current] = await tx.select().from(files).where(filesWhere(job)).for("update");
      if (!current || current.attempt !== attempt || current.state !== "running") return;
      // Even the last pg-boss delivery can be interrupted. Commit its successor with the release.
      const retry = (unavailable || job.signal?.aborted) && Date.now() < deadline;
      await tx.update(files).set({ state: retry ? "queued" : "failed", error: retry ? null : error, heartbeatAt: null }).where(fence);
      await tx.delete(rows).where(rowsWhere(job, attempt));
      if (retry) await enqueue(QUEUES.reportMake, { spaceId: f.spaceId, fileId: f.id }, { key: f.id, tx, startAfter: unavailable ? new Date(Date.now() + 5000) : undefined });
      else await notifyReport(tx, f, "failed");
    });
    const keep = await scoped(async tx => (await tx.select({ attempt: files.attempt, state: files.state }).from(files).where(filesWhere(job)))[0]);
    if (volume && (keep?.attempt !== attempt || keep.state !== "ready")) await removeArtifact(volume, f.spaceId, f.id, attempt);
    if (job.signal?.aborted) throw new Error("Report worker stopped");
  } finally {
    clearInterval(pulse); clearTimeout(timer); try { await artifact?.close(); } finally { await volume?.close(); }
  }
}
