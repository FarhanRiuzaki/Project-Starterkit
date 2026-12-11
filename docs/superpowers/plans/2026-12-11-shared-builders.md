# Shared Builders Delivery Index

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the approved space-access, shared-editor, report-generator and API-mapping program as four usable, verified increments.

**Architecture:** Central role definitions with per-space assignment; data-driven reusable editors; explicit module dataset/source registrations; existing BFF, RLS, connector transport, audit, jobs and realtime notification infrastructure. Each feature owns its records and exposes cross-module effects through its public API.

**Tech Stack:** Bun 1.4.3, Node 24, PostgreSQL 18, Next 16.4.5, React 19.3.0, TypeScript 6.0.3, Elysia 1.4.30, Drizzle 0.45.4, Zod 4.6.7. Exact additional pins and owning packages are in B/C; A/D add no dependency.

**Spec:** [Approved design](../specs/2026-12-11-shared-builders-design.md). Owner approval: “setuju”, 2026-12-11. The owner approved these implementation plans and selected subagent-per-task execution with a fresh reviewer on 2026-12-11; no feature is marked implemented.

## Global Constraints

- Follow AGENTS.md, current design-system/UI/copy standards and architecture tests. English product copy; token-based colors, spacing and motion; existing badges, notices, toasts, filters, tables and shell.
- The API owns authorization and persistence. Browser requests use same-origin BFF routes, CSRF, existing body limits and the documented route-check order. No new bespoke Next API route.
- All new space-owned tables use forced RLS and `withSpace`; global administration does not automatically expose a space's data. No client-supplied SQL, table names or arbitrary JavaScript execution.
- Pure contracts/helpers live in `packages/shared`; visual primitives live in `packages/ui`; web features do not import sibling features; API modules expose integrations through their `index.ts`.
- Preserve existing records, memberships, workflow snapshots, role edits and notification history. No database reset or migration that re-seeds over user edits.
- Keep existing global projects and existing workflow/connector behavior. Do not silently move global records into spaces.
- Scheduled reporting, arbitrary external SQL/database lookup designers and a general-purpose ETL orchestrator are separate extensions.
- No production connector calls, destinations or automatic sends are enabled by migration/demo. Local acceptance uses explicit local fixtures.
- Run `bun run check` before every commit. Do not weaken tests/limits or replace the current UI with older reference components to get a pass.

## Review Focus

1. Permission migration must preserve data without turning global roles into space access (A1/A2).
2. Approval eligibility changes must observe role identity and update notifications safely (A3/A4).
3. Shared editors must preserve newer edits after a failed save, conflict or stale response (B1/B4, C4, D4).
4. A downloaded/sent/generated artifact must honor current access and sensitivity rules (C2/C3/C5).
5. An external mutation with an uncertain outcome must not be retried as if it failed (D3; SFTP counterpart C5).

## Execution order and deliverables

| Order | Plan | Tasks | Completion evidence |
| --- | --- | --- | --- |
| A | [Dynamic space access](2026-12-11-space-access.md) | A1–A5 | Populated upgrade, scope/delegation/concurrency tests, dynamic approvers and Members/Roles E2E |
| B | [Shared editor foundations](2026-12-11-editor-foundations.md) | B1–B4 | DS examples, history/save-conflict tests, map/list/keyboard/touch parity |
| C | [Report generator](2026-12-11-report-generator.md) | C1–C6 | Four independently parsed outputs, bounded preview/jobs, artifact isolation and explicit SFTP fixture delivery |
| D | [OpenAPI mapping](2026-12-11-api-mapping.md) | D1–D5 | Member-source preview/publication/dev test, scoped evidence and safe owner-module execution fixture |

- [ ] A implemented and verified.
- [ ] B implemented and verified.
- [ ] C implemented and verified.
- [ ] D implemented and verified.
- [ ] Whole-program review, local upgrade/deployment and final evidence recorded.

Execution recommendation: **subagent-driven**, one task implementer and fresh reviewer at a time. These 20 tasks alter access, migration and external-effect contracts; independent checks are valuable. Do not run shared schema/permission edits concurrently. Native execution remains a valid owner choice: one implementer in this session with a fresh whole-branch reviewer. Owner selected subagent-driven execution on 2026-12-11.

## Workspace and source preservation

At planning start, HEAD is `fdeca5f` on main, with prior authorized UI/Docker/lockfile/DS changes uncommitted. Those are part of the working product and must remain available to all implementation tasks. The reference checkout is read-only.

Before implementation, invoke using-git-worktrees and inventory index/working tree. Take a binary tracked diff and an allowlisted copy of current untracked source files into `.superpowers/scratch/shared-builders/` (no env/secrets). Use an isolated branch/worktree from current HEAD plus that recorded overlay if required by the execution skill; verify its source matches the starting workspace. Never stash/reset/delete the user's work to get a clean baseline. Record which baseline edits belong to earlier tasks; do not include them accidentally in feature commits. If staying in this checkout is the owner's chosen method, preserve the same explicit path ownership. No merge/push is part of plan approval by itself.

Before each task, check current filenames/migration sequence against HEAD, read the owned files and applicable AGENTS.md, then run the named failing tests. File notation with braces denotes the listed existing files, not permission to mass-replace a feature directory. Future files named in task blocks are created by that task. Common tests/schema fixtures touched by a contract change belong to the same task even if not exhaustively repeated in the file list.

## Common validation and commit gate

For each task run the stated red test, implement, then targeted green suites. Fix test failures rather than skipping them. Use isolated `_test`/`_e2e` databases only. Before committing:

```sh
bun run api:schemas
bun run check
git diff --check
```

Skip schema generation only when no contract/route changed. Stage only owned paths/hunks; conventional commits as named in tasks. Do not claim a check result from another tree/revision. If a task changes source after verification, rerun the affected checks and the mandatory pre-commit gate.

At each feature/UI acceptance and at the program's final gate:

```sh
NEXT_DIST_DIR=.next-e2e bun run build
NEXT_DIST_DIR=.next-e2e bun run budget
```

Run Playwright from `apps/web` with `bunx playwright test <owned.spec.ts> --project=desktop --project=tablet --project=mobile`; add the owned spec names to tablet/mobile testMatch first so a missing project selection cannot be mistaken for coverage. The existing Playwright config starts isolated servers on 3123/4123. At final acceptance run `bun run e2e` for the entire suite, including existing workflows, connectors, audit, notifications and shell regressions. A1 upgrade tests use temporary test schemas, never production/local development schema resets. Verify 360 px overflow explicitly in addition to configured 390/834/1440 reference widths.

Check pinned dependencies at installation with `bun install --frozen-lockfile` after the intentional lock update, `bun run audit:dependencies` and runtime tests for the new library integration. A package-version substitution requires updating the plan and evidence; do not silently fall back. Source pins are from the inspected local reference except ExcelJS 4.4.0 (upstream streaming writer documented in C).

Artifacts/logs/screenshots stay in `.superpowers/scratch/shared-builders/`. Update API schema/endpoint tables, module ownership/RLS exceptions with negative fixtures, DS inventory, design/architecture/backlog and QA evidence. Do not mark a stage done on unit tests alone when its E2E/upgrade/download requirement is outstanding.

## Local deployment

After verified feature gates, preserve the current OrbStack compose overlay and build/run with the existing files:

```sh
docker --context orbstack compose --env-file .env.compose -f docker-compose.yml -f .git/orbstack.compose.yml up -d --build
```

Inspect config/volume mounts without printing env secrets first. Apply migrations through the existing owner-role path, never application-role DDL. Report storage in C requires a named persistent shared API/worker volume. Verify health, authenticated port-3000 navigation, migration idempotency and a local fixture flow. Never reset the local database or send to a real provider to make smoke tests easier. Existing authorization is for this local stack, not production deployment.

## Plan self-review

Checked approved scope against A–D: dynamic roles/migration/approvers; editor primitives/history/revisions/DS; all four report formats/preview/jobs/masking/download/retention/SFTP; mapping source/transforms/bindings/review/test/version pinning/scoped evidence. The per-plan Review Focus entries map to tests in their owning tasks. Cross-plan names are DataField, createDraftSaver, spaceAccessOf, registerReportDatasets, registerMappingSources and callBoundOperation; reports and mapping lifecycle intentionally differ (report activation vs mapping review).

Owner review is complete and subagent-driven execution is selected. Implementation starts with A1. Any later scope correction is recorded without treating the already approved design as unapproved again.
