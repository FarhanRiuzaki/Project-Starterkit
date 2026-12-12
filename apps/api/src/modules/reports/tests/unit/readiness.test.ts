import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Tx } from "../../../../kernel/db";
import { QUEUES } from "../../../../kernel/jobs";
import { prepareReportWorker } from "../../worker-readiness";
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

it("isolates rejected or stalled storage reads from cold startup and warm remote checks", async () => {
  const root = await mkdtemp(join(tmpdir(), "report-probe-"));
  const env = { REPORT_ROOT: root, REPORT_CHROMIUM_PATH: "/missing/report-chromium", REPORT_SFTP_ALLOWED_HOSTS: "localhost", DATA_ENCRYPTION_KEY: process.env.DATA_ENCRYPTION_KEY ?? Buffer.alloc(32, 1).toString("base64") };
  const before = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  const id = crypto.randomUUID();
  await writeFile(join(root, ".report-volume"), id, { mode: 0o600 });
  let mode: "ready" | "reject" | "held" = "reject", reads = 0;
  const hold = Promise.withResolvers<void>();
  const reader = { async limit() {
    reads++;
    if (mode === "held") await hold.promise;
    if (mode === "reject") throw new Error("binding unavailable");
    return [{ id }];
  } };
  const connection = { select: () => ({ from: () => reader }), execute: async () => {}, transaction: (fn: (tx: unknown) => unknown) => fn(connection) };
  const off = { storage: null, generate: false, deliver: false, checkDelivery: true };
  const ready = { ...off, storage: id, deliver: true };
  try {
    Object.assign(process.env, env);
    const worker = await prepareReportWorker(connection as unknown as Tx);
    expect(reads).toBe(0);
    expect(worker.handlers[QUEUES.reportSend]).toBeFunction();
    expect(await worker.capabilities()).toEqual(off);
    mode = "ready";
    expect(await worker.capabilities()).toEqual(ready);
    mode = "reject";
    expect(await worker.capabilities()).toEqual(off);
    mode = "held";
    const cold = await prepareReportWorker(connection as unknown as Tx);
    const prior = reads;
    const results = Promise.all([worker.capabilities(), worker.capabilities(), cold.capabilities()]);
    expect(await Promise.race([results, Bun.sleep(800).then(() => "blocked")])).toEqual([off, off, off]);
    expect(await worker.capabilities()).toEqual(off);
    expect(reads - prior).toBe(2);
    mode = "reject";
    hold.resolve();
    await new Promise<void>(resolve => setImmediate(resolve));
    mode = "ready";
    expect(await cold.capabilities()).toEqual(ready);
  } finally {
    hold.resolve();
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true });
  }
});
