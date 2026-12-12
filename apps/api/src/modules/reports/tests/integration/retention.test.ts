import { renameSync } from "node:fs";
import { expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";
import { mkdir, rm, readdir, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { client, db } from "../../../../kernel/db";
import { spaces, withSpace } from "../../../spaces";
import { purgeReportFiles } from "../../retention";
import { reportFiles } from "../../schema";
import { fileFixture, swapFixtureVolume } from "./file-fixture";

it("checks a thousand old ready artifacts in bounded scoped queries, preserving current attempts", async () => {
  const f = await fileFixture(), old = new Date(Date.now() - 120_000);
  try {
    await f.activate();
    const { id } = await (await f.request()).json() as { id: string };
    const scope = { spaceIds: [f.spaceId], userId: null };
    const [seed] = await withSpace(scope, tx => tx.select().from(reportFiles).where(eq(reportFiles.id, id)));
    const artifacts = Array.from({ length: 1000 }, () => {
      const id = crypto.randomUUID(), attempt = crypto.randomUUID();
      return { ...seed!, id, attempt, relativePath: [f.spaceId, id, attempt, "done"].join("."), idempotencyKey: id, state: "ready" as const };
    });
    async function touch(name: string) {
      const path = join(f.root, name);
      await writeFile(path, "");
      await utimes(path, old, old);
    }
    for (let start = 0; start < artifacts.length; start += 50) {
      const batch = artifacts.slice(start, start + 50);
      await withSpace(scope, tx => tx.insert(reportFiles).values(batch));
      await Promise.all(batch.map(row => touch(row.relativePath)));
    }
    let lookups = 0;
    const on = drizzle({ client, logger: { logQuery(query) {
      if (query.startsWith('select') && query.includes('from "report_files"') && query.includes('"relative_path"')) lookups++;
    } } });
    const t = performance.now();
    expect(await purgeReportFiles(on)).toEqual({ removed: 0 });
    const ms = performance.now() - t;
    console.info("report orphan scan", { candidates: artifacts.length, scopedLookups: lookups, ms: Math.round(ms) });
    expect(lookups).toBe(10);
    const other = crypto.randomUUID();
    await db.insert(spaces).values({ id: other, name: "Retention", code: "retention" });
    const stem = [f.spaceId, id, crypto.randomUUID()].join("."), running = stem + ".part", finished = stem + ".done";
    await withSpace(scope, tx => tx.update(reportFiles).set({ state: "running", heartbeatAt: new Date(), attempt: stem.split(".")[2] }).where(eq(reportFiles.id, id)));
    const absent = [other, crypto.randomUUID(), crypto.randomUUID(), "part"].join(".");
    const obsolete = [f.spaceId, artifacts[0]!.id, crypto.randomUUID(), "done"].join(".");
    const young = [f.spaceId, crypto.randomUUID(), crypto.randomUUID(), "part"].join(".");
    await Promise.all([running, finished, absent, obsolete].map(touch));
    await writeFile(join(f.root, young), "");
    await Promise.all([purgeReportFiles(on), unlink(join(f.root, absent)).catch((e: NodeJS.ErrnoException) => { if (e.code !== "ENOENT") throw e; })]);
    const kept = await readdir(f.root);
    for (const name of [young, running, finished, artifacts[0]!.relativePath]) expect(kept).toContain(name);
    for (const name of [absent, obsolete]) expect(kept).not.toContain(name);
    await withSpace(scope, tx => tx.update(reportFiles).set({ state: "ready", relativePath: finished }).where(eq(reportFiles.id, id)));
    expect(await purgeReportFiles(on)).toEqual({ removed: 1 });
    expect(await readdir(f.root)).toContain(finished);
  } finally { await f.cleanup(); }
}, 20_000);

it("preserves foreign volume artifacts until the bound volume returns", async () => {
  const f = await fileFixture(), name = [f.spaceId, crypto.randomUUID(), crypto.randomUUID(), "done"].join(".");
  const old = new Date(Date.now() - 120_000);
  async function orphan() { await writeFile(join(f.root, name), "private"); await utimes(join(f.root, name), old, old); }
  let restore: (() => Promise<void>) | undefined;
  try {
    await orphan();
    restore = await swapFixtureVolume(f.root);
    await orphan();
    expect(await purgeReportFiles(db)).toEqual({ removed: 0 });
    expect(await readdir(f.root)).toContain(name);
    await restore(); restore = undefined;
    expect(await purgeReportFiles(db)).toEqual({ removed: 1 });
    expect(await readdir(f.root)).not.toContain(name);
  } finally { await restore?.(); await f.cleanup(); }
});

it("keeps a foreign sentinel when a mount changes during the orphan metadata lookup", async () => {
  const f = await fileFixture(), original = f.root + "-original", other = f.root + "-other";
  const name = [f.spaceId, crypto.randomUUID(), crypto.randomUUID(), "done"].join("."), old = new Date(Date.now() - 120_000);
  let switched = false;
  try {
    await mkdir(other, { mode: 0o700 });
    await writeFile(join(other, ".report-volume"), crypto.randomUUID(), { mode: 0o600 });
    for (const dir of [f.root, other]) {
      await writeFile(join(dir, name), "private");
      await utimes(join(dir, name), old, old);
    }
    const on = drizzle({ client, logger: { logQuery(q) {
      if (!switched && q.startsWith("select") && q.includes('from "report_files"') && q.includes('"relative_path"')) {
        renameSync(f.root, original); renameSync(other, f.root); switched = true;
      }
    } } });
    expect(await purgeReportFiles(on)).toEqual({ removed: 0 });
    expect(switched).toBe(true);
    expect(await readdir(f.root)).toContain(name);
    renameSync(f.root, other); renameSync(original, f.root); switched = false;
    expect(await purgeReportFiles(db)).toEqual({ removed: 1 });
    expect(await readdir(other)).toContain(name);
  } finally {
    if (switched) { renameSync(f.root, other); renameSync(original, f.root); }
    await rm(other, { recursive: true, force: true }); await f.cleanup();
  }
});
