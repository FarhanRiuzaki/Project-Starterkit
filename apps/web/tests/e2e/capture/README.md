# Product captures

This is a **local macOS review tool**. CI does not select this config or run these captures, and only macOS
baselines exist. W1-4, W1-8, W1-9 and later visual slices must run it explicitly and review any baseline changes.
Run from the repository root with an isolated PostgreSQL database and free ports (omit `--update-snapshots` to compare):

```sh
E2E_DATABASE_URL=postgresql://postgres:password@127.0.0.1:55413/product_capture_e2e \
E2E_PORT=3133 E2E_API_PORT=4133 E2E_SCRATCH=product-capture \
NEXT_DIST_DIR=.next-e2e/product-capture \
bun run e2e --config playwright.capture.config.ts --update-snapshots
```

Review the PNGs next to `product-capture.spec.ts` before committing them. Naming, desktop/phone viewports,
device scale, and CSS-pixel screenshots follow `ds.spec.ts`; these shots include the settled shell and the full page.
Only the capture config selects this spec. Ordinary e2e and `/ds` snapshots use their existing seed and clock.
Regenerate platform-specific baselines on that platform; macOS images do not stand in for Linux verification.

The config refuses server reuse and any database name not ending in `_capture_e2e`. It drops and reseeds that
database on every run. `apps/api/test/fixtures/product-capture.ts` owns the fixed users and audit data; it refuses
production mode. It creates one real API session without signing in and changing the fixture's last-sign-in dates.
Its token and sealed browser state stay in the ignored scratch directory; never publish those artifacts.
Session expiry and idle checks still use PostgreSQL's real clock. The sealed test cookie has no expiry; API session
authorization and expiry still apply. This suite is for visual reads, not authentication or expiry testing.

`reference.json` supplies the time for the seed, API calculations, Next server rendering, and Playwright's
`setFixedTime`. The external `clock.mjs` preload requires explicit test mode; no app imports it, and the normal
production build contains no capture clock or seed. Next is built normally, then launched with the test preload
in `NODE_ENV=test` (Next's nonstandard-environment warning is expected). Timers and animation frames keep running.
The server HTML's `<time>` labels and hydrated/client-navigation labels are checked against that reference.
Every rendered `<time datetime>` must also fall within `reference.json`'s seeded window, 2029-12-01 through
2030-01-20. This fails on an unpinned service-written timestamp even if its relative label is internally consistent.
Captures wait for data, chart loading, fonts, network idle, finished animations, and opaque desktop sidebar labels.

Screenshot comparison uses **color threshold 0.02 and `maxDiffPixels: 0`**. It tolerates small rounded-edge
antialias noise, not visible tint changes; it is not a byte-identity assertion. Actual PNGs are also saved.

Two immediate ordinary runs prove repeatability, not passage of calendar days. There is no ambient-date environment
switch: JS rendering is deliberately pinned, while PostgreSQL `now()` remains unpinned. For a date-independence
experiment, run the suite against disposable PostgreSQL servers whose process clocks actually differ by a day
(for example, libfaketime in a task-owned container; never change the machine clock). Verify `SELECT now()` on each
server before capture. `capture-clock.json` in each run's scratch directory records SQL `now()`, a role's default
creation timestamp and the live session timestamps, so the clock change is observable rather than overwritten.
Compare both runs against the unchanged baselines. This exercises the remaining database-clock dependency; it does
not claim that a full calendar day elapsed on the workstation. Session checks use the same shifted database clock
as session creation. Keep test data within retention, since the normal janitor also uses database time.

Adding the screen to the matrix takes one row **after** its data, timestamps and loading conditions are prepared:

```ts
{ id: "approval-decision", path: `/approvals/${requestId}`, title: "Request title" },
```

That row gets both themes and both project sizes. Extend `settled` for any new lazy region not covered by its checks.

For W1-9's approval decision screen, create a valid populated request through the service rules, then normalize
the fixture-owned rows **inside the guarded capture seed**, using Drizzle updates scoped to their IDs. Do not
change the ordinary demo seed or production services. PostgreSQL `defaultNow()` and SQL `now()` are not changed
by the JS preload, so pin all relevant dates explicitly to offsets from `reference.now`:

- `approval_requests.requested_at` and non-null `decided_at`; keep a pending request's `decided_at` null.
- `approval_decisions.at` for every existing decision, in chronological order after the request.
- `workflows.created_at` and non-null `archived_at`; workflow and binding versions' `created_at`, `updated_at`,
  non-null `submitted_at` and `decided_at`; `approval_bindings.updated_at` if seeded.
- Dates shown from the linked subject, copied into the request's `context`, or displayed in activity history.
  Audit rows reject UPDATE: recreate only fixture-owned audit rows with explicit `at` during this isolated bootstrap,
  preserving their content, rather than disabling the production append-only trigger.

For example, after service creation, update the chosen request's `requestedAt` to two days before the reference
and its existing decisions' `at` to one day before the reference. Use `withSpace` when those fixture rows require space scope.
Query the resulting rows to verify the dates, and retain the rendered timestamp-window checks in the capture.
Only then add the matrix entry and produce the W1-9 baselines. A matrix entry alone does not make service data stable.

The approval decision is now in the matrix. Its guarded seed creates and publishes a two-level project archive
workflow and binding with different makers and checkers, asks as Admin User, and records Alya Pratama's first-level
approval through the services. Super Admin is explicitly named for the remaining level, so the capture shows the
note, Approve, Reject and override controls. The seed pins and checks the request, decision and version dates;
its service audit rows are recreated with fixed dates older than the existing dashboard's recent entries.
The original twelve baselines remain unchanged. Additional review screenshots at 1024 and 1280 px in both themes
are saved in the test output; the phone project skips these extra sizes because it has its own 390 px baselines.

The sidebar investigation is complete: its entrance fade lasts 220 ms and settled labels are opaque. The permanent
suite retains animation/opacity settlement checks; the three-second diagnostic probe is not run on every capture.
