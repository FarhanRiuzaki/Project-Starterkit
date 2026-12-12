// Run each case in a fresh Linux process against a disposable *_report_profile_test database.
// bun src/modules/reports/tests/operations/report-profile.ts xlsx-10k | xlsx-100k | widest | pdf
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";

import { columns, databaseUrl, name, total } from "./profile-case";
import "../../../../../test/helpers/preload";
import { fileFixture } from "../integration/file-fixture";
import { call } from "../../../../../test/helpers/app";
import { asAppRole } from "../../../../../test/helpers/app-role";
import { db } from "../../../../kernel/db";
import { boss, closeJobs, QUEUES, startWorker } from "../../../../kernel/jobs";
import { reportHandlers } from "../../worker";
import { reportWorkRows } from "../../schema";
import { withSpace } from "../../../spaces";

const fields = Array.from({ length: columns }, (_, col) => ({ key: "c" + col, label: "Column " + col, type: "text" as const, sensitive: false }));
let pages = 0;
const f = await fileFixture({ fields, read: async (_tx, _scope, _boundary, cursor, limit) => {
  assert.equal(limit, 500);
  pages++;
  const start = Number(cursor ?? 0), end = Math.min(total, start + limit);
  const rows = Array.from({ length: end - start }, (_, offset) => {
    const row = start + offset + 1;
    return { id: String(row), values: Object.fromEntries(fields.map((field, i) => [field.key, "row" + row + "-col" + i + "-fixture"])) };
  });
  return { rows, next: end < total ? String(end) : null };
} });
await db.transaction(asAppRole);
const pool = new SQL(databaseUrl, { max: 10, connection: { role: "app_probe", statement_timeout: 120_000 } });
const worker = drizzle({ client: pool });
let stop: (() => Promise<void>) | undefined;
try {
  const producer = await boss();
  await producer.deleteQueuedJobs(QUEUES.reportMake);
  f.spec.output.format = name === "pdf" ? "pdf" : "xlsx";
  await f.activate();
  const requested = await f.request();
  assert.equal(requested.status, 202);
  const { id } = await requested.json() as { id: string };
  const queue = QUEUES.reportMake, finished = Promise.withResolvers<void>();
  const handler = reportHandlers(worker)[queue];
  const start = Date.now(), base = process.memoryUsage.rss(), cpu = process.cpuUsage();
  let stagePeak = base, renderPeak = 0, renderLate = 0, stageCpu = 0;
  const sample = () => {
    const rss = process.memoryUsage.rss();
    if (!stageCpu && readdirSync(f.root).some(n => n.endsWith(".part"))) {
      const c = process.cpuUsage(cpu);
      stageCpu = c.user + c.system;
    }
    if (stageCpu) { renderPeak = Math.max(renderPeak, rss); renderLate = rss; }
    else stagePeak = Math.max(stagePeak, rss);
  };
  const timer = setInterval(sample, 40);
  try {
    stop = await startWorker({ [queue]: async job => {
      try { await handler(job); finished.resolve(); } catch (err) { finished.reject(err); throw err; }
    } }, { pollingSeconds: 0.5 });
    await finished.promise;
    sample();
  } finally { clearInterval(timer); }
  const elapsedMs = Date.now() - start, used = process.cpuUsage(cpu);
  const meta = await (await call("GET", f.base + "/files/" + id, { token: f.token })).json() as { state: string; bytes: number; checksum: string; detailRows: number; scanned: number; error?: string };
  assert.equal(meta.state, "ready", meta.error ?? "Report did not finish");
  assert.equal(meta.detailRows, total); assert.equal(meta.scanned, total);
  assert.equal(pages, Math.ceil(total / 500));
  const scoped = { spaceIds: [f.spaceId], userId: null };
  assert.equal((await withSpace(scoped, tx => tx.select().from(reportWorkRows).where(eq(reportWorkRows.fileId, id)))).length, 0);
  const res = await call("GET", f.base + "/files/" + id + "/download", { token: f.token });
  assert.equal(res.status, 200);
  const hash = createHash("sha256");
  for await (const chunk of res.body!) hash.update(chunk);
  assert.equal(hash.digest("hex"), meta.checksum);
  const artifact = readdirSync(f.root).find(n => n.endsWith(".done"))!;
  const reader = Bun.spawnSync(["python3", join(import.meta.dir, "report-readback.py"), f.spec.output.format, join(f.root, artifact), String(total), String(columns)]);
  assert.equal(reader.exitCode, 0, reader.stderr.toString());
  console.log(JSON.stringify({ name, rows: total, columns, pages, bytes: meta.bytes, sha256: meta.checksum, elapsedMs,
    rss: { base, stagePeak, renderPeak, renderLate }, cpuUs: { stage: stageCpu, render: used.user + used.system - stageCpu }, readback: reader.stdout.toString().trim() }));
} finally { await stop?.(); await closeJobs(); await pool.close(); await f.cleanup(); }
