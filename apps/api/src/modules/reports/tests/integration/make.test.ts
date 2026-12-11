import { expect, it } from "bun:test";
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
import { fileFixture } from "./file-fixture";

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
    expect(await readdir(f.root)).toEqual([]);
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
