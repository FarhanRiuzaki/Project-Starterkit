import path from "node:path";
import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/** Separate, read-only visual suite; never runs against an ordinary E2E or production database. */
const root = path.resolve(import.meta.dirname, "../..");
const servers = base.webServer;
// Config exports may contain one server or an array; this repository always has the API and web pair.
const [api, web] = Array.isArray(servers) ? servers : [];
if (!api || !web) throw new Error("Capture needs the API and web test servers.");
if (!new URL(api.env!.DATABASE_URL!).pathname.endsWith("_capture_e2e")) {
  throw new Error("Product captures require a dedicated database ending in _capture_e2e.");
}
if (process.env.E2E_REUSE === "1") throw new Error("Product captures must start fresh servers and seed data.");
const clock = path.join(root, "apps/web/tests/e2e/capture/clock.mjs");
const captureEnv = { NODE_ENV: "test", E2E_PRODUCT_CAPTURE: "1" };
process.env.E2E_CAPTURE_SESSION_SECRET = web.env!.SESSION_SECRET!;

export default defineConfig({
  ...base,
  testIgnore: [],
  testMatch: /product-capture\.spec\.ts/,
  globalSetup: "./tests/e2e/capture/setup.ts",
  use: { ...base.use, timezoneId: "Asia/Jakarta" },
  projects: base.projects!.filter((p) => p.name !== "tablet").map((p) => ({ ...p, testMatch: /product-capture\.spec\.ts/ })),
  webServer: [
    { ...api, command: `bun --preload ${clock} apps/api/test/fixtures/product-capture.ts && bun --preload ${clock} apps/api/src/index.ts`,
      env: { ...api.env, ...captureEnv } },
    { ...web, command: `bun run build && NODE_ENV=test node --import ${clock} node_modules/next/dist/bin/next start -p ${process.env.E2E_PORT ?? 3123}`,
      env: { ...web.env, E2E_PRODUCT_CAPTURE: "1" } },
  ],
});
