import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import reference from "../../tests/e2e/capture/reference.json" with { type: "json" };

const clock = path.resolve(import.meta.dirname, "../../tests/e2e/capture/clock.mjs");
describe("test-only product capture clock", () => {
  it("refuses the seed in production or on an ordinary database before opening a connection", () => {
    const seed = path.resolve(import.meta.dirname, "../../../api/test/fixtures/product-capture.ts");
    for (const env of [
      { NODE_ENV: "production", DATABASE_URL: "postgresql://localhost/product_capture_e2e" },
      { NODE_ENV: "test", DATABASE_URL: "postgresql://localhost/product_e2e" },
    ] as const) {
      const result = spawnSync("bun", [seed], { env: { ...process.env, ...env, E2E_PRODUCT_CAPTURE: "1" }, encoding: "utf8" });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("Product capture seed requires test mode and a dedicated _capture_e2e database.");
    }
  });
  it("refuses production and ordinary test processes", () => {
    for (const env of [{ NODE_ENV: "production", E2E_PRODUCT_CAPTURE: "1" }, { NODE_ENV: "test", E2E_PRODUCT_CAPTURE: "0" }] as const) {
      const result = spawnSync(process.execPath, ["--import", clock, "-e", "Date.now()"], { env: { ...process.env, ...env }, encoding: "utf8" });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("The product capture clock requires");
    }
  });
  it("pins Date construction and Date.now across different ambient days without freezing timers", () => {
    for (const ambient of ["2026-01-01T00:00:00Z", "2035-06-15T12:00:00Z"]) {
      const output = execFileSync(process.execPath, ["--import", clock, "-e",
        "setTimeout(() => console.log(JSON.stringify([Date.now(), new Date().toISOString(), new Date(0).toISOString()])), 5)"], {
        env: { ...process.env, NODE_ENV: "test", E2E_PRODUCT_CAPTURE: "1", E2E_CAPTURE_HOST_TIME: ambient }, encoding: "utf8",
      });
      expect(JSON.parse(output.trim().split("\n").at(-1)!)).toEqual([Date.parse(reference.now), reference.now, "1970-01-01T00:00:00.000Z"]);
    }
  });
});
