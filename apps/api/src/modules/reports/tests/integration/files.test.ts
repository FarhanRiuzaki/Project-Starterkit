import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { provisionReportVolume } from "../../volume";
import { makeReport } from "../../make";
import { expect, it } from "bun:test";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../../../../kernel/db";
import { users } from "../../../users";
import { rolePermissions } from "../../../rbac";
import { spaces, spaceMembers, withSpace } from "../../../spaces";
import { reportFiles, reportWorkRows } from "../../schema";
import { call, resetData, signIn } from "../../../../../test/helpers/app";
import { fileFixture, swapFixtureVolume } from "./file-fixture";

it("reserves a single requester-private file, rejects conflicting reuse and hides queued bytes", async () => {
  const f = await fileFixture();
  try {
    await f.activate();
    const [a,b] = await Promise.all([f.request(), f.request()]);
    expect(a.status).toBe(202); expect(b.status).toBe(202);
    const dto = await a.json() as { id: string; state: string };
    expect(await b.json()).toEqual(dto);
    expect(dto.state).toBe("queued");
    expect((await f.request({ ...f.input, masking: "full" })).status).toBe(409);
    const url = f.base + "/files/" + dto.id;
    expect((await call("GET", url + "/download", { token: f.token })).status).toBe(409);
    expect((await call("GET", url, { token: f.admin })).status).toBe(404);
    expect(await (await call("GET", f.base + "/files", { token: f.admin })).json()).toMatchObject({ items: [], total: 0 });
  } finally { await f.cleanup(); }
});

it("preserves authorized historical files after archive and hides full files immediately after revocation", async () => {
  const f = await fileFixture();
  try {
    await f.activate();
    const { id } = await (await f.request({ ...f.input, masking: "full" })).json() as { id: string };
    const url = f.base + "/files/" + id;
    await makeReport(db, { spaceId: f.spaceId, fileId: id });
    expect((await call("PATCH", f.base + "/templates/" + f.template.id, { token: f.token, body: { archived: true } })).status).toBe(200);
    const download = await call("GET", url + "/download", { token: f.token });
    expect(download.status).toBe(200); await download.body?.cancel();
    await db.delete(rolePermissions).where(and(eq(rolePermissions.roleId, f.roleId), eq(rolePermissions.permission, "report.download_full")));
    expect((await call("GET", url + "/download", { token: f.token })).status).toBe(403);
    expect(await (await call("GET", f.base + "/files", { token: f.token })).json()).toMatchObject({ items: [], total: 0 });
    expect((await f.request({ ...f.input, idempotencyKey: "another" })).status).toBe(409);
  } finally { await f.cleanup(); }
});
it("rejects path substitution, expires artifacts and removes staged rows and orphan attempts", async () => {
  const f = await fileFixture();
  try {
    await f.activate();
    const { id } = await (await f.request()).json() as { id: string };
    await makeReport(db, { spaceId: f.spaceId, fileId: id });
    const scope = { spaceIds: [f.spaceId], userId: null };
    await withSpace(scope, tx => tx.update(reportFiles).set({ relativePath: "../outside" }).where(eq(reportFiles.id, id)));
    const url = f.base + "/files/" + id + "/download";
    expect((await call("GET", url, { token: f.token })).status).toBe(404);
    const orphan = [f.spaceId, Bun.randomUUIDv7(), Bun.randomUUIDv7(), "part"].join(".");
    await writeFile(join(f.root, orphan), "partial");
    const future = new Date(Date.now() + 8 * 86400000);
    const { purgeReportFiles } = await import("../../retention");
    expect((await purgeReportFiles(db, future)).removed).toBeGreaterThan(0);
    expect((await call("GET", url, { token: f.token })).status).toBe(404);
    expect(await readdir(f.root)).toEqual([".report-volume"]);
    expect(await withSpace(scope, tx => tx.select().from(reportWorkRows))).toHaveLength(0);
  } finally { await f.cleanup(); }
});

it("checks ownership, scoped provider policy and current membership on protected reads, including the explicit Superadmin exception", async () => {
  let allowed = true;
  const f = await fileFixture({ authorizeArtifact: async () => allowed });
  try {
    await f.activate();
    const { id } = await (await f.request()).json() as { id: string };
    await makeReport(db, { spaceId: f.spaceId, fileId: id });
    const detail = f.base + "/files/" + id, url = detail + "/download", superadmin = await signIn("superadmin");
    expect((await call("GET", url, { token: f.admin })).status).toBe(404);
    const exception = await call("GET", url, { token: superadmin });
    expect(exception.status).toBe(200); await exception.body?.cancel();
    allowed = false;
    expect((await call("GET", url, { token: superadmin })).status).toBe(403);
    expect((await call("GET", detail, { token: f.token })).status).toBe(403);
    expect(await (await call("GET", f.base + "/files", { token: f.token })).json()).toMatchObject({ items: [], total: 0 });
    allowed = true;
    const [u] = await db.select().from(users).where(eq(users.username, "viewer"));
    await db.delete(spaceMembers).where(and(eq(spaceMembers.spaceId, f.spaceId), eq(spaceMembers.userId, u!.id)));
    expect((await call("GET", url, { token: f.token })).status).toBe(403);
    const other = Bun.randomUUIDv7();
    await db.insert(spaces).values({ id: other, name: "Other", code: "other" });
    expect((await call("GET", url.replace(f.spaceId, other), { token: superadmin })).status).toBe(404);
  } finally { await f.cleanup(); }
});

it("refuses new jobs during a worker outage, replays admitted work and serves its ready bytes", async () => {
  const f = await fileFixture();
  const origin = process.env.REPORT_WORKER_ORIGIN;
  try {
    await f.activate();
    const first = await f.request();
    expect(first.status).toBe(202);
    const { id } = await first.json() as { id: string };
    await makeReport(db, { spaceId: f.spaceId, fileId: id });
    process.env.REPORT_WORKER_ORIGIN = "http://127.0.0.1:1";
    const unavailable = await f.request({ ...f.input, idempotencyKey: Bun.randomUUIDv7() });
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toMatchObject({ error: { code: "unavailable" } });
    expect(await (await f.request()).json()).toMatchObject({ id, state: "ready" });
    const response = await call("GET", f.base + "/files/" + id + "/download", { token: f.token });
    expect(response.status).toBe(200);
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0);
    expect(await (await call("GET", f.base + "/files", { token: f.token })).json()).toMatchObject({ total: 1 });
  } finally {
    if (origin === undefined) delete process.env.REPORT_WORKER_ORIGIN; else process.env.REPORT_WORKER_ORIGIN = origin;
    await f.cleanup();
  }
});

it("keeps retained metadata and bytes across a missing volume and refuses a different worker volume", async () => {
  const f = await fileFixture();
  try {
    await f.activate();
    const { id } = await (await f.request()).json() as { id: string };
    await makeReport(db, { spaceId: f.spaceId, fileId: id });
    const url = f.base + "/files/" + id + "/download";
    const next = { ...f.input, idempotencyKey: Bun.randomUUIDv7() };
    f.workerHealth.storage = crypto.randomUUID();
    expect((await f.request(next)).status).toBe(503);
    process.env.REPORT_ROOT = f.root + "/missing";
    const download = await call("GET", url, { token: f.token });
    expect(download.status).toBe(503);
    const { purgeReportFiles } = await import("../../retention");
    expect(await purgeReportFiles(db, new Date(Date.now() + 8 * 86400000))).toEqual({ removed: 0 });
    process.env.REPORT_ROOT = f.root;
    const restored = await call("GET", url, { token: f.token });
    expect(restored.status).toBe(200); await restored.body?.cancel();
  } finally { await f.cleanup(); }
});

it("finds captured names in historical and new JSONB rows without changing requester visibility", async () => {
  const f = await fileFixture();
  try {
    await f.activate();
    const { id } = await (await f.request()).json() as { id: string };
    const scope = { spaceIds: [f.spaceId], userId: null };
    const store = () => withSpace(scope, tx => tx.select({
      shape: sql<string>`jsonb_typeof(${reportFiles.policyContext})`,
      context: reportFiles.policyContext, snapshot: reportFiles.versionSnapshot,
    }).from(reportFiles).where(eq(reportFiles.id, id)));
    const [before] = await store();
    const lookup = (token: string) => call("GET", f.base + "/files?q=oste", { token }).then(r => r.json());
    expect(await lookup(f.token)).toMatchObject({ total: 1, items: [{ id }] });
    expect(before?.shape).toBe("object");
    await withSpace(scope, tx => tx.update(reportFiles).set({
      policyContext: sql`to_jsonb(${reportFiles.policyContext}::text)`,
      versionSnapshot: sql`to_jsonb(${reportFiles.versionSnapshot}::text)`,
    }).where(eq(reportFiles.id, id)));
    const [historical] = await store();
    expect(historical).toEqual({ ...before!, shape: "string" });
    expect(await lookup(f.token)).toMatchObject({ total: 1, items: [{ id }] });
    expect(await lookup(f.admin)).toMatchObject({ total: 0, items: [] });
    expect(await (await f.request()).json()).toMatchObject({ id });
    await makeReport(db, { spaceId: f.spaceId, fileId: id });
    expect(await (await call("GET", f.base + "/files/" + id, { token: f.token })).json()).toMatchObject({ id, state: "ready" });
  } finally { await f.cleanup(); }
});

it("keeps draft previews and editing available while refusing a sample without a renderer", async () => {
  const f = await fileFixture();
  try {
    f.workerHealth.generate = false;
    const save = await call("PATCH", f.versionRoute, { token: f.token, body: { spec: f.spec, revision: 1 } });
    expect(save.status).toBe(200);
    const { revision } = await save.json() as { revision: number };
    expect((await call("POST", f.versionRoute + "/preview", { token: f.token, body: { revision } })).status).toBe(200);
    const sample = await call("POST", f.versionRoute + "/sample", { token: f.token, body: { revision, masking: "masked", idempotencyKey: crypto.randomUUID() } });
    expect(sample.status).toBe(503);
    expect(await (await call("GET", f.base + "/files", { token: f.token })).json()).toMatchObject({ total: 0 });
  } finally { await f.cleanup(); }
});

it("concurrent provisioners bind only one existing directory and never recreate a bound missing marker", async () => {
  await resetData();
  const root = await mkdtemp(join(tmpdir(), "report-bind-"));
  try {
    const dirs = [join(root, "a"), join(root, "b")], ids = [crypto.randomUUID(), crypto.randomUUID()];
    for (const [i, dir] of dirs.entries()) {
      await mkdir(dir, { mode: 0o700 });
      await writeFile(join(dir, ".report-volume"), ids[i]!, { mode: 0o600 });
      await writeFile(join(dir, "legacy.done"), "preserved");
    }
    const results = await Promise.allSettled(dirs.map(dir => provisionReportVolume(dir, db)));
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const accepted = results.findIndex(r => r.status === "fulfilled"), selected = dirs[accepted]!;
    expect(await provisionReportVolume(selected, db)).toBe(ids[accepted]!);
    expect(await readFile(join(selected, "legacy.done"), "utf8")).toBe("preserved");
    await rm(join(selected, ".report-volume"));
    await expect(provisionReportVolume(selected, db)).rejects.toThrow();
    expect(await readdir(selected)).toEqual(["legacy.done"]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

it("rejects both new generation and ready downloads on a substituted volume, even when the worker reports its identity", async () => {
  const f = await fileFixture();
  let restore: (() => Promise<void>) | undefined;
  try {
    await f.activate();
    const { id } = await (await f.request()).json() as { id: string };
    await makeReport(db, { spaceId: f.spaceId, fileId: id });
    restore = await swapFixtureVolume(f.root);
    f.workerHealth.storage = await readFile(join(f.root, ".report-volume"), "utf8");
    expect((await f.request({ ...f.input, idempotencyKey: crypto.randomUUID() })).status).toBe(503);
    expect((await call("GET", f.base + "/files/" + id + "/download", { token: f.token })).status).toBe(503);
    await restore(); restore = undefined;
    const download = await call("GET", f.base + "/files/" + id + "/download", { token: f.token });
    expect(download.status).toBe(200);
    expect((await download.arrayBuffer()).byteLength).toBeGreaterThan(0);
  } finally { await restore?.(); await f.cleanup(); }
});
