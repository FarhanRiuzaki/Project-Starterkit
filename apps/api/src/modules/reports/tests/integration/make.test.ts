import { expect, it } from "bun:test";
import { QUEUES, startWorker, boss } from "../../../../kernel/jobs";
import { reportHandlers } from "../../worker";
import { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";
import { asAppRole } from "../../../../../test/helpers/app-role";
import { eq, and } from "drizzle-orm";
import { mkdir, writeFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { withSpace } from "../../../spaces";
import { notificationEvents } from "../../../notifications";
import { rolePermissions } from "../../../rbac";
import { reportFiles, reportWorkRows } from "../../schema";
import { createHash } from "node:crypto";
import { call } from "../../../../../test/helpers/app";
import { db } from "../../../../kernel/db";
import { fileFixture, swapFixtureVolume } from "./file-fixture";

it("publishes complete masked bytes once across worker redelivery", async () => {
  const f = await fileFixture();
  try {
    await f.activate();
    const queued = await f.request();
    expect(queued.status).toBe(202);
    const { id } = await queued.json() as { id: string };
    const { makeReport } = await import("../../make");
    await makeReport(db, { spaceId: f.spaceId, fileId: id });
    const url = f.base + "/files/" + id;
    const dto = await (await call("GET", url, { token: f.token })).json() as { checksum: string; state: string; bytes: number };
    expect(dto.state).toBe("ready");
    const download = await call("GET", url + "/download", { token: f.token });
    expect(download.status).toBe(200);
    const bytes = Buffer.from(await download.arrayBuffer());
    expect(bytes.byteLength).toBe(dto.bytes);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(dto.checksum);
    await makeReport(db, { spaceId: f.spaceId, fileId: id });
    expect(await (await call("GET", url, { token: f.token })).json()).toEqual(dto);
    const events = await withSpace({ spaceIds: [f.spaceId], userId: null }, tx => tx.select().from(notificationEvents)
      .where(and(eq(notificationEvents.type, "report.ready"), eq(notificationEvents.subjectId, id))));
    expect(events).toHaveLength(1); expect(events[0]!.recipientIds).toHaveLength(1);
  } finally { await f.cleanup(); }
});

it("fails a queued report after template archive before reading the source", async () => {
  let reads = 0;
  const f = await fileFixture({ read: async () => { reads++; return { rows: [], next: null }; } });
  try {
    await f.activate(); const { id } = await (await f.request()).json() as { id: string };
    await call("PATCH", f.base + "/templates/" + f.template.id, { token: f.token, body: { archived: true } });
    await (await import("../../make")).makeReport(db, { spaceId: f.spaceId, fileId: id });
    expect(reads).toBe(0);
    expect(await (await call("GET", f.base + "/files/" + id, { token: f.token })).json()).toMatchObject({ state: "failed" });
  } finally { await f.cleanup(); }
});
it("fences a former attempt and cleans its pre-ready completed bytes before retrying the captured draft", async () => {
  const f = await fileFixture();
  try {
    const sample = await call("POST", f.versionRoute + "/sample", { token: f.token, body: { masking: "masked", idempotencyKey: "sample", revision: 1 } });
    expect(sample.status).toBe(202);
    const dto = await sample.json() as { id: string; createdAt: string; expiresAt: string };
    expect(Math.abs(Date.parse(dto.expiresAt) - Date.parse(dto.createdAt) - 86400000)).toBeLessThan(2000);
    const id = dto.id, old = Bun.randomUUIDv7(), scope = { spaceIds: [f.spaceId], userId: null };
    const stalePath = [f.spaceId, id, old, "done"].join(".");
    await mkdir(f.root, { recursive: true });
    await writeFile(join(f.root, stalePath), "uncommitted artifact");
    await withSpace(scope, tx => tx.update(reportFiles).set({ attempt: old, state: "running", heartbeatAt: new Date(Date.now() - 90000) }).where(eq(reportFiles.id, id)));
    expect((await call("GET", f.base + "/files/" + id + "/download", { token: f.token })).status).toBe(409);
    await call("DELETE", f.versionRoute, { token: f.token, body: { revision: 1 } });
    await (await import("../../make")).makeReport(db, { spaceId: f.spaceId, fileId: id });
    expect(await readdir(f.root)).not.toContain(stalePath);
    const res = await call("GET", f.base + "/files/" + id + "/download", { token: f.token });
    expect(res.status).toBe(200); expect(await res.text()).not.toContain("uncommitted artifact");
    expect(await withSpace(scope, tx => tx.select().from(reportWorkRows))).toHaveLength(0);
  } finally { await f.cleanup(); }
});
it("fails the captured dataset version, policy and job deadline closed", async () => {
  const f = await fileFixture();
  try {
    await f.activate();
    const scope = { spaceIds: [f.spaceId], userId: null };
    for (const change of [{ datasetVersion: 9 }, { policyVersion: 9 }, { policyContext: { startedAt: Date.now() - 600001 } }]) {
      const { id } = await (await f.request({ ...f.input, idempotencyKey: Bun.randomUUIDv7() })).json() as { id: string };
      await withSpace(scope, tx => tx.update(reportFiles).set(change).where(eq(reportFiles.id, id)));
      await (await import("../../make")).makeReport(db, { spaceId: f.spaceId, fileId: id });
      const [row] = await withSpace(scope, tx => tx.select().from(reportFiles).where(eq(reportFiles.id, id)));
      expect(row).toMatchObject({ state: "failed", checksum: null, relativePath: null });
      if ("policyContext" in change) expect(row?.error).toContain("10 minutes");
      expect((await call("GET", f.base + "/files/" + id + "/download", { token: f.token })).status).not.toBe(200);
    }
  } finally { await f.cleanup(); }
});
it("checks the requester's full grant after each source page and removes staged rows on revocation", async () => {
  let reads = 0;
  const f = await fileFixture({ read: async (tx) => {
    reads++;
    await tx.delete(rolePermissions).where(and(eq(rolePermissions.roleId, f.roleId), eq(rolePermissions.permission, "report.download_full")));
    return { rows: [{ id: "1", values: { name: "Name", username: "secret", roleNames: "", active: true } }], next: "another-page" };
  } });
  try {
    await f.activate();
    const { id } = await (await f.request({ ...f.input, masking: "full" })).json() as { id: string };
    await (await import("../../make")).makeReport(db, { spaceId: f.spaceId, fileId: id });
    expect(reads).toBe(1);
    const [done] = await withSpace({ spaceIds: [f.spaceId], userId: null }, tx => tx.select().from(reportFiles).where(eq(reportFiles.id, id)));
    expect(done?.state).toBe("failed"); expect(done?.error).not.toContain("secret");
    expect(await readdir(f.root)).toEqual([".report-volume"]);
  } finally { await f.cleanup(); }
});

it("runs concurrent fenced attempts under the non-bypass worker role, publishing only the winner's bytes", async () => {
  const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  let runs = 0;
  const f = await fileFixture({ read: async () => {
    const n = ++runs;
    if (n === 1) { entered.resolve(); await resume.promise; }
    return { rows: [{ id: "row", values: { name: n === 1 ? "Old attempt" : "New attempt", username: "private", roleNames: "Member", active: true } }], next: null };
  } });
  await db.transaction(tx => asAppRole(tx));
  const pool = new SQL(process.env.DATABASE_URL!, { max: 4, connection: { role: "app_probe", statement_timeout: 5000 } });
  try {
    const on = drizzle({ client: pool }), { makeReport } = await import("../../make");
    await f.activate();
    const { id } = await (await f.request()).json() as { id: string };
    const job = { spaceId: f.spaceId, fileId: id }, scope = { spaceIds: [f.spaceId], userId: null };
    const original = makeReport(on, job);
    await entered.promise;
    const waiting = Promise.withResolvers<void>();
    // Recovery claims the row lock while the former attempt is still staging its page.
    const takeover = withSpace(scope, async tx => {
      waiting.resolve();
      await tx.update(reportFiles).set({ state: "queued", heartbeatAt: null }).where(eq(reportFiles.id, id));
    }, on).then(() => makeReport(on, job));
    await waiting.promise;
    await Bun.sleep(30);
    resume.resolve();
    await Promise.all([original, takeover]);
    expect(runs).toBe(2);
    const res = await call("GET", f.base + "/files/" + id + "/download", { token: f.token });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("New attempt"); expect(text).not.toContain("Old attempt"); expect(text).not.toContain("private");
    expect((await readdir(f.root)).filter(n => n.endsWith(".done"))).toHaveLength(1);
    expect(await withSpace(scope, tx => tx.select().from(reportWorkRows), on)).toHaveLength(0);
  } finally { resume.resolve(); await pool.close(); await f.cleanup(); }
});

it("stages masked formula results before ordering and drops the entire attempt on duplicate source identity", async () => {
  let seen: unknown[] = [];
  const f = await fileFixture({ read: async (tx, { spaceId }, _boundary, cursor) => {
    if (cursor) seen = await tx.select({ cells: reportWorkRows.values, key: reportWorkRows.groupKey }).from(reportWorkRows).where(eq(reportWorkRows.spaceId, spaceId));
    return { rows: [{ id: "same", values: { name: "A", username: "do-not-stage", roleNames: "Member", active: true } }], next: cursor ? null : "next" };
  } });
  try {
    f.spec.columns[1]!.content = { kind: "formula", expression: "size(row.username)" };
    f.spec.groups = ["name"];
    await f.activate();
    const { id } = await (await f.request()).json() as { id: string };
    await (await import("../../make")).makeReport(db, { spaceId: f.spaceId, fileId: id });
    expect(seen).toHaveLength(1);
    const { MASK } = await import("@starterkit/shared/audit");
    expect(seen[0]).toEqual({ cells: ["A", MASK, "Member", true], key: ['"A"'] });
    expect(await (await call("GET", f.base + "/files/" + id, { token: f.token })).json()).toMatchObject({ state: "failed", checksum: null });
    expect(await withSpace({ spaceIds: [f.spaceId], userId: null }, tx => tx.select().from(reportWorkRows))).toHaveLength(0);
  } finally { await f.cleanup(); }
});

it("recovers an interrupted final pg-boss delivery under its original deadline", async () => {
  const queue = QUEUES.reportMake, deliveries: string[] = [], interrupted = Promise.withResolvers<void>();
  const starts: unknown[] = [];
  const f = await fileFixture({ read: async tx => {
    const [file] = await tx.select().from(reportFiles);
    starts.push(file!.policyContext.startedAt);
    if (starts.length === 1) await interrupted.promise;
    return { rows: [{ id: "winner", values: { name: "Complete", username: "private", roleNames: "Member", active: true } }], next: null };
  } });
  let stop: (() => Promise<void>) | undefined;
  try {
    // resetData has removed previous test files; clear their pending jobs on this isolated test queue.
    const producer = await boss();
    await producer.deleteQueuedJobs(queue);
    await f.activate();
    const queued = await f.request();
    expect(queued.status).toBe(202);
    const { id } = await queued.json() as { id: string };
    const [original] = await producer.findJobs(queue, { key: id });
    expect(original).toMatchObject({ state: "created", retryLimit: 2 });
    // Shorten only this HTTP-created delivery so its expiry exhausts its retry budget.
    expect(await producer.update(queue, undefined, { id: original!.id, retryLimit: 0, expireInSeconds: 1 }))
      .toEqual({ jobs: [original!.id], updated: 1 });
    const handler = reportHandlers(db)[queue], scope = { spaceIds: [f.spaceId], userId: null };
    stop = await startWorker({ [queue]: async job => {
      if ((job.data as { fileId: string }).fileId !== id) return;
      deliveries.push(job.id);
      job.signal!.addEventListener("abort", () => interrupted.resolve(), { once: true });
      await handler(job);
    } }, { pollingSeconds: 0.5, superviseSeconds: 1, concurrency: { [queue]: 1 } });
    let state: string | undefined;
    for (const end = Date.now() + 6500; Date.now() < end; ) {
      const [file] = await withSpace(scope, tx => tx.select({ state: reportFiles.state }).from(reportFiles).where(eq(reportFiles.id, id)));
      state = file?.state;
      if (state === "ready" || state === "failed") break;
      await Bun.sleep(50);
    }
    expect(deliveries).toContain(original!.id);
    expect((await producer.getJobById(queue, original!.id))).toMatchObject({ state: "failed", retryLimit: 0 });
    expect(state).toBe("ready");
    expect(new Set(deliveries).size).toBe(2);
    expect(await producer.getJobById(queue, deliveries[1]!)).toMatchObject({ retryLimit: 2 });
    expect(await producer.getQueue(queue)).toMatchObject({ retryLimit: 2 });
    expect(starts).toEqual([expect.any(Number), starts[0]]);
    const response = await call("GET", f.base + "/files/" + id + "/download", { token: f.token });
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain("Complete"); expect(text).not.toContain("private");
  } finally { interrupted.resolve(); await stop?.(); await f.cleanup(); }
}, 15000);

it("a queued generation survives volume substitution during staging with its original deadline", async () => {
  let swap = async () => {}, restore: (() => Promise<void>) | undefined;
  const f = await fileFixture({ read: async () => { await swap(); return { rows: [], next: null }; } });
  let stop: (() => Promise<void>) | undefined;
  try {
    await f.activate();
    const { id } = await (await f.request()).json() as { id: string };
    swap = async () => { restore = await swapFixtureVolume(f.root); swap = async () => {}; };
    const scope = { spaceIds: [f.spaceId], userId: null };
    const row = async () => (await withSpace(scope, tx => tx.select().from(reportFiles).where(eq(reportFiles.id, id))))[0]!;
    const deliveries: string[] = [], first = Promise.withResolvers<void>();
    const handler = reportHandlers(db)[QUEUES.reportMake]!;
    stop = await startWorker({ [QUEUES.reportMake]: async job => {
      if ((job.data as { fileId: string }).fileId !== id) return;
      deliveries.push(job.id);
      try { await handler(job); } finally { first.resolve(); }
    } }, { pollingSeconds: 0.5, concurrency: { [QUEUES.reportMake]: 1 } });
    await first.promise;
    const interrupted = await row();
    expect(interrupted.state).toBe("queued");
    expect(interrupted.policyContext.startedAt).toBeNumber();
    expect(await readdir(f.root)).toEqual([".report-volume"]);
    await restore!(); restore = undefined;
    for (const until = Date.now() + 15_000; Date.now() < until && (await row()).state !== "ready"; ) await Bun.sleep(100);
    const done = await row();
    expect(done.state).toBe("ready");
    expect(done.policyContext.startedAt).toBe(interrupted.policyContext.startedAt);
    expect(new Set(deliveries).size).toBeGreaterThan(1);
    expect(await readdir(f.root)).toContain(done.relativePath!);
  } finally { await stop?.(); await restore?.(); await f.cleanup(); }
}, 30_000);
