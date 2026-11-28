# Product captures

Run from the repository root with an isolated PostgreSQL database and free ports:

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
Captures wait for data, chart loading, fonts, network idle, finished animations, and opaque desktop sidebar labels.

Prove independence from the host's wall-clock context by running without `--update-snapshots` twice, adding
`E2E_CAPTURE_HOST_TIME=2026-01-01T00:00:00Z` for one run and `E2E_CAPTURE_HOST_TIME=2035-06-15T12:00:00Z` for the
other. The test preload first installs that ambient clock and then applies the fixed reference; the browser does
the same. This simulates different host dates without changing the machine or other workers' clocks. Screenshot
comparison permits zero differing pixels (`maxDiffPixels: 0`), using the same default color/antialias comparator
as `/ds` (color threshold 0.2). This is a visual zero-diff check, not byte identity: Chromium can vary rounded-edge
antialias colors by one or two levels between captures. Actual PNGs are also saved in the test output.
The PostgreSQL/session clock is intentionally not simulated.

To add another screen, seed its data in the test seed and add one row to `SCREENS` in `product-capture.spec.ts`:

```ts
{ id: "approval-decision", path: `/approvals/${requestId}`, title: "Request title" },
```

That row gets both themes and both project sizes. Extend `settled` if the new screen has a lazy region not covered
by the generic loading checks. The populated approval decision belongs to W1-9, after its seed is available.

The sidebar observation test records natural opacity samples for three seconds and saves a settled screenshot.
It also reconstructs the CSS fade at 10 ms by pausing its animation; that explicitly labelled diagnostic screenshot
illustrates an early frame, not a persistent application state or a baseline.
