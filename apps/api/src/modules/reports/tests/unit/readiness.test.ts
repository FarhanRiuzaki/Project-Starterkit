import { expect, it } from "bun:test";
import { reportActionAvailable } from "../../readiness";

it("fails closed on malformed health, redirects, stalled bodies and a configured non-origin", async () => {
  const previous = process.env.REPORT_WORKER_ORIGIN;
  let mode = "invalid", follows = 0;
  const target = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => {
    follows++;
    return Response.json({ reports: { storage: null, generate: false, deliver: false, checkDelivery: true } });
  } });
  const worker = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: req => {
    expect(new URL(req.url).pathname).toBe("/healthz");
    if (mode === "redirect") return Response.redirect(target.url.href);
    if (mode === "stall") return new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode("{")); } }));
    return Response.json({ reports: { checkDelivery: "true" } });
  } });
  try {
    process.env.REPORT_WORKER_ORIGIN = worker.url.origin;
    for (mode of ["invalid", "redirect", "stall"]) expect(await reportActionAvailable("checkDelivery")).toBe(false);
    process.env.REPORT_WORKER_ORIGIN = target.url.origin + "/different-path";
    expect(await reportActionAvailable("checkDelivery")).toBe(false);
    expect(follows).toBe(0);
  } finally {
    if (previous === undefined) delete process.env.REPORT_WORKER_ORIGIN; else process.env.REPORT_WORKER_ORIGIN = previous;
    await worker.stop(true); await target.stop(true);
  }
});

it("keeps remote delivery checks available when local storage is disabled", async () => {
  const prior = process.env.REPORT_ROOT, origin = process.env.REPORT_WORKER_ORIGIN;
  const worker = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () =>
    Response.json({ reports: { storage: crypto.randomUUID(), generate: true, deliver: true, checkDelivery: true } }) });
  try {
    process.env.REPORT_ROOT = ""; process.env.REPORT_WORKER_ORIGIN = worker.url.origin;
    expect(await reportActionAvailable("generate")).toBe(false);
    expect(await reportActionAvailable("deliver")).toBe(false);
    expect(await reportActionAvailable("checkDelivery")).toBe(true);
  } finally {
    await worker.stop(true);
    if (prior === undefined) delete process.env.REPORT_ROOT; else process.env.REPORT_ROOT = prior;
    if (origin === undefined) delete process.env.REPORT_WORKER_ORIGIN; else process.env.REPORT_WORKER_ORIGIN = origin;
  }
});
