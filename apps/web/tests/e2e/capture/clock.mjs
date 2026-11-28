import { readFileSync } from "node:fs";

// Explicit test-process preload, never imported by app code or included in the production build.
// Timers/performance and PostgreSQL's session clock remain real; only JS wall time is fixed.
if (process.env.NODE_ENV !== "test" || process.env.E2E_PRODUCT_CAPTURE !== "1") {
  throw new Error("The product capture clock requires NODE_ENV=test and E2E_PRODUCT_CAPTURE=1.");
}
const RealDate = Date;
const { now } = JSON.parse(readFileSync(new URL("./reference.json", import.meta.url), "utf8"));
const fixed = RealDate.parse(now);
// The optional ambient clock exercises the same fixture from different host-date contexts.
const ambient = process.env.E2E_CAPTURE_HOST_TIME;
if (ambient && !Number.isFinite(RealDate.parse(ambient))) throw new Error("Invalid E2E_CAPTURE_HOST_TIME.");
function dateAt(ms) {
  return new Proxy(RealDate, {
    construct(target, args) { return Reflect.construct(target, args.length ? args : [ms]); },
    apply() { return new RealDate(ms).toString(); },
    get(target, key) { return key === "now" ? () => ms : Reflect.get(target, key); },
  });
}
if (ambient) globalThis.Date = dateAt(RealDate.parse(ambient));
const before = new Date().toISOString();
globalThis.Date = dateAt(fixed);
console.info(`[product-capture clock] ambient=${before} reference=${new Date().toISOString()}`);
