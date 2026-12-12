import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "@playwright/test";
import { SCRATCH } from "./tests/e2e/global-setup";

/**
 * Playwright against the real stack: the API on E2E_API_PORT (4123) over its own database, reset and seeded at
 * start, and a production build of the web on E2E_PORT (3123) in .next-e2e; never the dev servers (:3000, :4000) or
 * their .next. Three projects (design-system §0): `desktop` 1440 × 900 runs every spec; `tablet` 834 × 1112 runs
 * responsive.spec, responsive-data.spec, a11y.spec, palette-keyboard.spec (its palette cases), approval-decision.spec, list-toolbar.spec, approvals-queue.spec and wave1-a11y.spec (bulk, footer, request); `mobile` 390 × 844
 * (touch, mobile emulation, 3× pixels) runs those, no-flicker.spec (its sidebar navigations are desktop and tablet only), ds.spec (the phone baselines) and
 * reauth.spec (the password sheet before connecting an account). One worker (the database and the sign-in rate limits are shared by every test),
 * artifacts under .superpowers/scratch/ (gitignored; E2E_SCRATCH names the folder). Screenshot baselines are
 * committed next to their spec (`*.spec.ts-snapshots/`). E2E_REUSE=1 reuses servers already running on those ports.
 */
const PORT = Number(process.env.E2E_PORT ?? 3123);
const API_PORT = Number(process.env.E2E_API_PORT ?? 4123);
const ROOT = path.resolve(import.meta.dirname, "../..");
const DIST = process.env.NEXT_DIST_DIR?.trim() || ".next-e2e";
const devDist = path.resolve(import.meta.dirname, ".next");
const testDist = path.resolve(import.meta.dirname, DIST);
if (testDist === devDist || testDist.startsWith(`${devDist}${path.sep}`)) {
  throw new Error("E2E NEXT_DIST_DIR must be outside the dev .next directory.");
}

/**
 * The E2E database: E2E_DATABASE_URL, else apps/api/.env's DATABASE_URL with `_e2e` appended to the name. Refused
 * unless the name ends in `_e2e`: the API command below drops and recreates its schema.
 */
function e2eDatabaseUrl(): string {
  const env = path.join(ROOT, "apps/api/.env");
  const fromFile = existsSync(env) ? readFileSync(env, "utf8").match(/^DATABASE_URL=(.*)$/m)?.[1]?.trim().replace(/^"(.*)"$/, "$1") : undefined;
  const raw = process.env.E2E_DATABASE_URL ?? fromFile;
  if (!raw) throw new Error("No E2E database: set E2E_DATABASE_URL, or run `bun run setup` (apps/api/.env).");
  const u = new URL(raw);
  if (!process.env.E2E_DATABASE_URL && !u.pathname.endsWith("_e2e")) u.pathname += "_e2e";
  if (!u.pathname.endsWith("_e2e")) throw new Error("The E2E database name must end in _e2e (its schema is dropped at start).");
  return u.href;
}

/**
 * One random internal token and encryption key per run, shared by both servers; the token through the environment, so
 * the workers read the same one (showcase-off.spec.ts starts its own web server against this API).
 */
const INTERNAL_API_TOKEN = (process.env.E2E_INTERNAL_API_TOKEN ??= randomBytes(32).toString("base64url"));
const DB = e2eDatabaseUrl();
/** For the specs that move the database clock's view of a row (helpers.ts `ageReauth`); never another database. */
process.env.E2E_DB = DB;

export default defineConfig({
  testDir: "tests/e2e",
  testIgnore: /product-capture\.spec\.ts/,
  outputDir: path.join(SCRATCH, "test-results"),
  reporter: [["list"]],
  workers: 1,
  globalSetup: "./tests/e2e/global-setup.ts",
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    { name: "tablet", testMatch: /(?:^|\/)(responsive|responsive-data|a11y|palette-keyboard|approval-decision|list-toolbar|list-history|scope-labels|space-access|approvals-queue|density-text|detail-composition|wave1-a11y|notifications|audit-readable|editor-foundations|mappings|reports|report-delivery|global-feedback|filter-menu)\.spec\.ts/, use: { viewport: { width: 834, height: 1112 } } },
    { name: "mobile", testMatch: /(?:^|\/)(responsive|responsive-data|a11y|palette-keyboard|no-flicker|ds|reauth|approval-decision|list-toolbar|list-history|scope-labels|space-access|approvals-queue|density-text|detail-composition|wave1-a11y|notifications|audit-readable|editor-foundations|mappings|reports|report-delivery|global-feedback|filter-menu)\.spec\.ts/, use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 } },
  ],
  webServer: [
    {
      // From the repo root: create the database when missing, drop + migrate + seed it, then serve.
      command: `bun -e 'await (await import("./apps/api/src/db/migrate.ts")).createDatabase(process.env.DATABASE_URL)' && bun run --filter @starterkit/api db:reset && bun apps/api/src/modules/reports/volume.ts && (INTEGRATION_ALLOW_PRIVATE=true bun apps/api/src/worker.ts & bun apps/api/src/index.ts)`,
      cwd: ROOT,
      url: `http://127.0.0.1:${API_PORT}/readyz`,
      reuseExistingServer: process.env.E2E_REUSE === "1",
      timeout: 120_000,
      // Explicit values win over apps/api/.env, which Bun also loads: nothing here can reach the dev database.
      env: {
        NODE_ENV: "development", REPORT_SFTP_ALLOWED_HOSTS: "127.0.0.1", REPORT_ROOT: path.join(SCRATCH, "report-files"), DATABASE_URL: DB, MIGRATION_DATABASE_URL: DB, API_HOST: "127.0.0.1", API_PORT: String(API_PORT), WORKER_HEALTH_PORT: String(API_PORT + 1), REPORT_WORKER_ORIGIN: `http://127.0.0.1:${API_PORT + 1}`,
        INTERNAL_API_TOKEN, DATA_ENCRYPTION_KEY: randomBytes(32).toString("base64"), APP_URL: `http://localhost:${PORT}`,
        OAUTH_MOCK: "true", LDAP_MOCK: "true", MAIL_TRANSPORT: "log", LOG_LEVEL: "warn",
        SEED_SUPERADMIN_NAME: "", SEED_SUPERADMIN_EMAIL: "", SEED_SUPERADMIN_USERNAME: "", SEED_SUPERADMIN_PASSWORD: "",
      },
    },
    {
      command: process.env.E2E_PREBUILT === "1" ? "node scripts/start-e2e-web.mjs" : "bun run build && node scripts/start-e2e-web.mjs",
      url: `http://localhost:${PORT}/login`,
      reuseExistingServer: process.env.E2E_REUSE === "1",
      timeout: 300_000,
      env: {
        NEXT_DIST_DIR: DIST, PORT: String(PORT), SESSION_SECRET: randomBytes(32).toString("base64url"),
        API_BASE_URL: `http://127.0.0.1:${API_PORT}`, APP_URL: `http://localhost:${PORT}`, INTERNAL_API_TOKEN, OAUTH_MOCK: "true",
        // A production build hides the design-system catalog unless told; the /ds specs and baselines need it.
        DESIGN_SYSTEM_PAGES: "true",
      },
    },
  ],
});
