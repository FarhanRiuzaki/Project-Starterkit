import { expect, it } from "bun:test";
import { and, eq } from "drizzle-orm";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { db } from "../../../../kernel/db";
import { users } from "../../../users";
import { rolePermissions } from "../../../rbac";
import { spaces, spaceMembers, withSpace } from "../../../spaces";
import { reportFiles, reportWorkRows } from "../../schema";
import { makeReport } from "../../make";
import { call, signIn } from "../../../../../test/helpers/app";
import { fileFixture } from "./file-fixture";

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
    expect(await readdir(f.root)).toEqual([]);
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
