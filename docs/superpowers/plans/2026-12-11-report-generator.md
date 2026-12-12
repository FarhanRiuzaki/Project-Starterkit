# Report Generator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a working space-roster report designer with preview, CSV/XLSX/TXT/PDF generation, protected downloads and explicit SFTP delivery.

**Architecture:** Reports owns templates, versions, artifacts and jobs; datasets register through module public APIs. The same normalized renderer supplies preview and all writers. Worker generation is bounded, retryable and separate from HTTP request lifetime; access is checked again for artifacts and delivery.

**Tech Stack:** Existing pinned stack from A/B; API additions `@marcbachmann/cel-js` 8.0.0, `exceljs` 4.4.0, `playwright-core` 1.63.0, `ssh2` 1.17.0, dev `@types/ssh2` 1.15.6. CEL/Playwright/ssh2 versions match the inspected reference. ExcelJS uses its [documented streaming writer](https://github.com/exceljs/exceljs/blob/v4.4.0/README.md#streaming-xlsx-writer), avoiding the reference's whole-workbook accumulation. Check pinned package manifests/lock integrity and compatibility during installation; no dependency upgrade is implied.

**Spec:** [Approved design](../specs/2026-12-11-shared-builders-design.md), Delivery C. Depends on A/B. [Common gate](2026-12-11-shared-builders.md).

## Global Constraints

- All new space-owned tables use forced RLS and `withSpace`; global administration does not automatically expose a space's data. No client-supplied SQL, table names or arbitrary JavaScript execution.
- English product copy; token-based colors, spacing and motion; existing badges, notices, toasts, filters, tables and shell.
- 100 output columns, three grouping levels, 64 KB request body including the spec, 5 displayed preview rows from at most 200 scanned records, and 5,000 detail rows for PDF.
- Preview is clearly labelled as a sample. Sample totals are labelled as such, never represented as whole-dataset totals.
- Files and samples are private to their requester in this delivery; Superadmin retains its explicit all-access exception. Default retention 7 days, samples 24 hours.
- Report editors activate drafts directly. Existing workflow/connector maker-checker behavior remains unchanged.
- Scheduled reporting, arbitrary external SQL/database lookup designers and a general-purpose ETL orchestrator are separate extensions.

## Review Focus

1. Derived/grouped/filtered output must not disclose a sensitive field through an otherwise harmless column (C2).
2. A queued job whose requester lost access must not produce or expose a file (C3).
3. An interrupted worker after rename but before database completion must not expose a partial/duplicate artifact (C3).
4. A second tab, a removed field or an obsolete dataset version must preserve the local draft and block unsafe activation (C1/C4).
5. A lost SFTP reply is not evidence the remote write failed; retry must not overwrite or duplicate an unknown outcome (C5).

## Provider and job contracts

Create shared `DataField` usage from B. Report IDs/dataset IDs are distinct. Provider interface in `modules/reports/registry.ts`:

```ts
type DatasetScope = { spaceId: string; userId: string };
type DatasetBoundary = { kind: 'live'; cutoff: string; capturedAt: string };
type DatasetPage = { rows: { id: string; values: Record<string, DataValue> }[]; next: string|null };
type DatasetProvider = {
  key: string; version: number; label: string; fields: readonly DataField[];
  authorize(tx: InTx, scope: DatasetScope): Promise<boolean>;
  boundary(tx: InTx, scope: DatasetScope): Promise<DatasetBoundary>;
  read(tx: InTx, scope: DatasetScope, boundary: DatasetBoundary, cursor: string|null, limit: number): Promise<DatasetPage>;
  authorizeArtifact(tx: InTx, scope: DatasetScope, context: {policyVersion:number; datasetVersion:number}): Promise<boolean>;
};
```

Register with `registerReportDatasets(defs: readonly DatasetProvider[]): void` at module composition in API and worker. Reject duplicate key/version registration with different implementations. `spaces.members@1` reads current members and role labels in ID order up to a captured maximum user ID; `next` is the last user ID. Each page is read in a short transaction. Additions beyond cutoff are excluded; edits/removals during generation can be reflected in later pages. UI/file metadata states “Data read during generation”; do not call this a consistent source snapshot. Provider membership checks and policy version 1 apply to preview, job and artifact. UUID cutoff does not imply a point-in-time snapshot.

Worker limits fixed here: 500 records/page; at most 100,000 scanned source records, 100,000 detail output rows, 256 MiB staged values and 256 MiB output per job; 10 minutes including rendering; two concurrent make jobs per worker. PDF additionally stops at 5,000 detail rows. Reject oversized values/specs and terminate a limit-exceeding job with actionable failure; never return a truncated “ready” file. Formula limits: 2,000 characters/expression, AST 200 nodes/depth 20, 10,000 evaluation steps/row, 10,000-character result. No comprehensions/macros, regex execution, dynamic field access or user-defined functions.

## Task 1: C1 — Dataset registry, schema and template lifecycle

**Files:** Create `packages/shared/src/{reports,report-spec}.ts`, `packages/shared/src/contracts/reports.ts`; `apps/api/src/modules/reports/{index,controller,schema,registry,service,rules}.ts`; `modules/spaces/report-dataset.ts`; migrations `0021_reports.sql`/`0022_reports_rls.sql` and meta; report registry/template/RLS tests. Modify module registry, permissions, audit vocabulary, seed/local, worker composition, contract emit script and API docs. Migration sequence follows A4 and is reserved against the execution head.

**Interfaces:** `ReportSpec` schema version 1: `{dataset:{key,version},columns,filters,groups,sections,totals,output}`. Columns `{id,header,content,format,layout,total}`; content union field/ref/fallback, formula/expression, text/value, rownum. Filter operators `is,is_not,any_of,contains,empty,not_empty,gt,lt`; groups field keys only, max 3. Sections title/header/footer text tokens; output csv/xlsx/txt/pdf, filename pattern, masking, delimiter/quote/encoding/lineEnding; text widths 1–200 characters. Explicit defaults come from `defaultReportSpec(dataset)` and are covered by a round-trip fixture. Draft schema permits incomplete field/formula/name selections; activation rejects them with field paths. Unknown schema version fails closed.

Tables: `report_templates` (space,name,dataset,archived); `report_versions` (template,version,revision,status draft/active/retired,spec,specHash,maker,activatedAt); `report_files` (requester,version snapshot,dataset version/boundary,policy context,masking,state,counts,checksum,relative path,expiry,error); `report_work_rows` (space,file,attempt,ordinal,source ID,normalized authorized values/group key). Unique one draft and one active version per template; version writes CAS on revision; all child foreign keys include space ID. Work rows have no public endpoint and are purged on completion/failure/expiry.

Permissions: `report.view`, `report.edit`, `report.generate`, `report.download`, `report.download_full`, `report.deliver`, `report.destination_manage`, all space-scoped. Any action implies report.view; full-data implies download. Destination configuration additionally requires app `integration.manage`. Seed no existing non-Superadmin grant; local/demo seed grants a demo reporting role explicitly.

Routes below `/v1/spaces/:spaceId/reports`: paged GET `/datasets`, `/templates`; POST `/templates`; GET/PATCH `/templates/:id`; POST `/:id/draft` under templates; GET/PATCH `/templates/:id/versions/:versionId`; POST same version `/activate`; DELETE same version for a draft discard. Query sort allowlists and guards follow existing conformance. The PATCH body is `{revision,spec,name?}` and returns `{revision,version}`; stale revision is 409 invalid_state with a recoverable conflict message.

- [ ] Add failing registry/template tests: another space returns 403/404; role from another space grants nothing; unknown dataset/field/version rejected on activation; invalid draft can be saved; two concurrent saves of revision 4 yield one revision 5 and one 409; activate does not require a second person; active version immutable; no-op audit empty.
- [ ] Run `cd apps/api && bun test src/modules/reports/tests/integration/templates.test.ts src/modules/reports/tests/unit/registry.test.ts`; expect missing-module/new-contract failures.
- [ ] Implement registry, roster provider, constraints, public exports, routes, demo preset and lifecycle. Dataset catalog filters by provider authorization. Archive stops generation/new edits but preserves authorized file access until retention. Delete/discard keeps complete redacted audit snapshots.
- [ ] Run report contract/unit/integration/RLS tests and schema/conformance checks; expect pass on fresh and upgraded schemas.
- [ ] Run `bun run api:schemas` and `bun run check`; commit as `feat(reports): add scoped datasets and versioned report templates`.

## Task 2: C2 — Safe renderer and bounded preview

**Files:** Create `modules/reports/{formula,fields,cells,lines,preview}.ts`, report tests `unit/{formula,cells,lines}.test.ts`, `integration/preview.test.ts`; extend shared report contracts and controller. Add CEL dependency and lockfile here. Extend `lib/shared/queries.ts` for report keys only when used by web in C4.

**Interfaces:** `compileReport(spec: ReportSpec,fields: readonly DataField[]): CompiledReport`; result includes validated referenced-field set and `renderRow(values): RenderedRow`. `RenderedRow={cells:DataValue[];masked:boolean[];groupKey:string[]}`; `ReportLine` union detail/group/subtotal/total/header/footer. `previewReport(ctx,templateId,versionId,{revision?,spec?,parameters}): Promise<ReportPreviewDto>` returns lines, columns, scanned count, sample flag, masked mode and field-path problems. POST `/templates/:id/versions/:versionId/preview` permits unsaved spec only to editors; viewers see stored versions only.

- [ ] Add assertions:
  ```ts
  expect(preview.rows.length).toBeLessThanOrEqual(5);
  expect(provider.scanned).toBeLessThanOrEqual(200);
  expect(preview.sample).toBe(true);
  expect(renderedSensitiveFormula).toEqual(maskedCell);
  expect(compileUnsafeFormula.ok).toBe(false);
  ```
  Cover grouping/filter inference, unavailable fields, dynamic indexes, division by zero, null values, malicious HTML, formula budget exhaustion, literal `=...` text and stale revision.
- [ ] Run report formula/cell/preview tests; confirm each fails for the missing behavior.
- [ ] Implement allowlisted CEL over `row.<stableFieldKey>` only. Derive references from validated AST/static access, not a regex that misses dynamic lookups. Sensitive field-derived columns/totals mask; grouping/filtering on sensitive fields is refused in masked mode so membership/counts do not disclose their values. Full mode needs both report.download_full and provider permission. Parse numbers/dates explicitly; unknown fields return problems rather than raw values. Use same cells/lines in every writer.
- [ ] Run targeted suites and golden normalized-line fixtures for all sections, grouping/subtotals, summary-only and formatting. Preview scans at most one 200-record page and labels totals accordingly.
- [ ] Run `bun run check`; commit as `feat(reports): render validated designs with bounded masked previews`.

## Task 3: C3 — Worker files, protected downloads and retention

**Files:** Create `modules/reports/{make,files,worker,write-csv,write-xlsx,write-txt,write-pdf,pdf-html,notifications}.ts`, `tests/integration/{make,files,writers}.test.ts`; modify `kernel/{config,jobs}.ts`, worker/registry/janitor, API Dockerfile, compose files/examples and API docs. Add ExcelJS/Playwright dependencies and pinned worker Chromium installation; use matching browser revision for Playwright 1.63.0, verify executable in build, record image dependency in docs.

**Interfaces:** POST `/files` body `{templateId,parameters,masking,idempotencyKey}` returns file DTO; POST version `/sample` captures the draft and is editor-only. Paged GET `/files`, GET `/files/:id`, GET `/files/:id/download` (streamed BFF response, safe Content-Disposition). `enqueueReport(tx,ctx,input): Promise<ReportFileDto>`, `makeReport(on:Tx,{spaceId,fileId}):Promise<void>`, `authorizeReportFile(tx,ctx,fileId):Promise<FileRow>`, `purgeReportFiles(on,now):Promise<{removed:number}>`. Queues `reports.make` and existing notification fanout; default make concurrency 2. Config `REPORT_ROOT`, `REPORT_CHROMIUM_PATH`; make limits are constants from the provider/job contract above. Fresh job uses captured parameters and draft/active spec; retry cannot switch to a new template version.

- [ ] Write failing tests for duplicate idempotency key (same input returns same file; different input 409), worker redelivery, revoked requester, full-data revocation, owner-only list/download, traversal, partial files, stale attempts, dataset version mismatch and expiry. Assert ready file hash/bytes match; 100,001 scanned records fails; PDF row 5,001 fails; byte/time budget returns failed with no downloadable file.
- [ ] Run the new make/files tests; expect missing routes/worker/writers.
- [ ] Stage normalized authorized rows in `report_work_rows` in 500-row transactions, respecting 256 MiB bound and source-ID uniqueness. Order staged rows by canonical group key then captured ordinal; render totals in a streaming pass rather than holding an unbounded map. Mask before staging in masked mode. Keep no long transaction open while writing files. Each attempt has a fencing token and heartbeat; only the current attempt may mark ready. Write exclusive UUID-derived partial paths, fsync/close then rename on the same volume, then commit metadata/checksum + notify. After a crash, verify existing completed bytes against the stored spec/attempt before adoption or clean and retry. Never serve by path or merely by file existence.
- [ ] Implement CSV/TXT incremental writers and ExcelJS streaming row commits with sharedStrings disabled; plain strings never become workbook formulas. PDF renders escaped HTML with JS and network disabled, one bounded browser per job closed in finally. Output paths and partials stay below REPORT_ROOT with restrictive permissions. API/worker mount the same persistent volume; janitor purges staged rows, orphan partials, expired files and failed attempts safely. Recheck authorization at each job batch and before ready/download; no source payload in notifications/errors.
- [ ] Run writer round-trip fixtures, crash/revocation/idempotency/RLS tests and API contract generation; run `bun run check`. Commit as `feat(reports): generate and protect report artifacts in background jobs`.

## Task 4: C4 — Designer and report-library UI

**Files:** Create `apps/web/src/features/reports/{reports-page,templates-page,designer-page,report-canvas,data-pane,inspector-pane,report-page,use-reports,spec-model,report-columns,shapes}.tsx/.ts`, related tests; thin routes under `app/(main)/spaces/[spaceId]/reports/` for files, templates, template detail and versions. Modify nav/prefs/query keys/category vocabulary and prefetch reads. Use B primitives; read installed Next docs before route/client changes.

**Interfaces:** Hooks use report module query keys and B's revision-aware saver. `spec-model.ts` exports pure add/move/replace/duplicate/remove column, toggle section, group and format operations on ReportSpec. `useReportPreview` takes draft revision/parameters and ignores stale responses. B history wraps every structural/typing edit; server 409 retains local draft and offers Copy local JSON/Reload saved version.

- [ ] Add tests for drag/keyboard equivalent output, typing grouped in undo, undo removal, format-specific settings, active/read-only versions, invalid draft saved but activation blocked, save failure/retry, two-tab conflict and preview error preserving design. Assert roster field catalog labels, masked values, sample totals, file state and current permission gating.
- [ ] Run new web tests before implementation; expected missing views/hooks.
- [ ] Build catalog → canvas → inspector using FieldList, Inspector, EditorLayout, shared formatting/reordering, JsonView and existing toast/notice/filter components. Support columns, formulas, text/row numbers, filters, group/subtotals, summary-only, optional sections, filename/date tokens, four format controls and sample generation. Preview shows render problems inline by field. Lists use server pagination, saved views, columns, legends and five states; status changes invalidate through existing notification SSE plus refetch-on-focus, not a permanent polling interval.
- [ ] Run focused tests and report E2E: create roster design, preview, edit/undo, activate, generate, open and download all four formats. Parse downloaded files independently of the writer, verify PDF text via a reader and count data rows/headers. Test revoked access and second user ownership failure. Responsive/a11y/light/dark/reduced motion coverage at common widths.
- [ ] Run full common gate; commit as `feat(web): add report library and visual report designer`.

## Task 5: C5 — Explicit SFTP delivery and ambiguous-outcome recovery

**Files:** Create `modules/reports/{destinations,delivery}.ts`, `tests/integration/delivery.test.ts`, destination/send contracts and schema migration; create web `reports/{destinations-page,destination-dialog,send-dialog,sends-panel}.tsx` and tests. Modify reports controller/index/worker/jobs/config and nav. Install ssh2/types here.

**Interfaces:** Scoped destination CRUD at `/reports/destinations`, paged sends at `/reports/sends`, POST `/files/:id/send` with `{destinationId,idempotencyKey}` and explicit confirm UI. Destination create/update/delete uses A2's guard `{space:'report.destination_manage',requireApp:'integration.manage'}` with architecture tests. Send requires report.deliver, file download rights and ownership. Store encrypted credentials with destination/space AAD, hostname/port/root folder, required SHA256 host-key fingerprint, no plaintext credential response. Server config `REPORT_SFTP_ALLOWED_HOSTS` explicitly bounds reachable destinations.

States queued/sending/sent/failed/unknown; sends record attempts, file checksum, destination snapshot, stable remote temp/final path and sanitized errors. `sendReport(on,{spaceId,sendId}): Promise<void>` uses a worker queue with per-send fencing. Filename collision policy is fail, never overwrite another file. Upload to a UUID temp path then rename; the same attempt recovery checks remote bytes/checksum before marking sent. A reconnect that cannot establish outcome marks unknown; only explicit “Check delivery” reconciles it. “Send again” creates a new confirmed logical send, never an automatic duplicate of unknown.

- [ ] Add tests using a local SFTP fixture: wrong host key, disallowed host, traversal, revoked file access, duplicate queue delivery, disconnect before upload, disconnect after rename, collision, unknown outcome, retry after safe failure and expired file. Assert no unsafe automatic second upload and no credential in audit/error/log.
- [ ] Run delivery tests; expect missing implementation.
- [ ] Implement with bounded connections (10 s connect, 5 minute attempt, 3 known-safe transport retries at 10/30/90 s); never hold database transactions across network I/O. Recheck grants/destination/file before each attempt. Add destination/send activity entries and existing notification definitions. No destination/auto-send seed in production.
- [ ] Run tests plus explicit-confirm UI E2E against a local fixture only. Audit export/IDOR/RLS, download-to-send authorization parity and API docs.
- [ ] Run common gate; commit as `feat(reports): deliver authorized files through explicit SFTP sends`.

## Task 6: C6 — Upgrade and operational acceptance

**Files:** `README.md`, `.env.compose.example`, `docker-compose.yml`, `docker-compose.dev.yml`, `docs/{architecture,design,qa,backlog}.md`, report E2E and architecture fixtures.

**Interfaces:** Startup with reporting configured has persistent shared storage and pinned Chromium. Missing optional storage configuration produces an explicit unavailable report action rather than crashing unrelated modules; enabling report jobs requires both storage and PDF renderer readiness.

- [ ] Add failing configuration/health tests for worker missing volume/browser; test fixture report survives API/worker restart and expires via janitor. Add a bounded large-data job verifying limits and kept memory independent of the total XLSX workbook.
- [ ] Run config/report operational tests before final configuration changes.
- [ ] Document provider registration, live-read consistency, masking policy, permissions, limits, storage backup/retention and SFTP recovery. Update generated API schemas and module ownership assertions. Keep existing report preview limits visible in UI and docs.
- [ ] Run all C suites, `bun run check`, build/E2E/budget and isolated populated upgrade. Deploy verified local stack on port 3000 with a persistent report volume; use seeded/local fixture destinations only for send acceptance. Preserve existing DB and secrets.
- [ ] Commit as `docs(reports): verify report generation and delivery operations`; C is complete only when C1–C6 are evidenced.

### C3 dependency verification amendment

Keep the exact direct pins ExcelJS 4.4.0 and Playwright Core 1.63.0. C3 verification identified three production advisories through the ExcelJS dependency tree. Scope the Archiver 7.0.1, unzipper 0.12.5 and uuid 11.1.1 overrides to ExcelJS, and glob 14.0.6 to archiver-utils. The pinned ExcelJS worksheet adapter supplies a Node stream to Archiver and honors destination backpressure. The concurrent development dependency remediation updates typescript-estree's minimatch to 11.0.12, ESLint's cross-spawn to 7.1.1 and happy-dom's ws to 8.23.0. Verify the frozen lock, zero-advisory audit and streamed workbook readback under the pinned runtimes.

Final dependency verification: GHSA-2756-j7rr-9464 affects unzipper through 0.12.4. The ExcelJS-scoped override is 0.12.5; the frozen install and dependency audit must use that exact patched version.
