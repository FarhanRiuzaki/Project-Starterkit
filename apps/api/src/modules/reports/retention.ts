import { and, eq, gt, lt, lte, ne, or } from "drizzle-orm";
import { lstat, opendir, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { Tx } from "../../kernel/db";
import { enqueue, QUEUES } from "../../kernel/jobs";
import { isUuid } from "../../kernel/parse";
import { spaces, withSpace } from "../spaces";
import { recoverDeliveries } from "./delivery";
import { STALE_MS } from "./make";
import { reportFiles as files, reportWorkRows as rows } from "./schema";
import { removeArtifact, storageRoot } from "./storage";

async function removeOrphans(on: Tx, now: Date) {
  const root = storageRoot();
  const dir = await opendir(root).catch((e: NodeJS.ErrnoException) => { if (e.code !== "ENOENT") throw e; });
  if (!dir) return 0;
  let count = 0;
  for await (const entry of dir) {
    const parts = entry.name.split("."), [spaceId, id, attempt, extension] = parts;
    if (parts.length !== 4 || !spaceId || !id || !attempt || !isUuid(spaceId) || !isUuid(id) || !isUuid(attempt) || !["part", "done"].includes(extension!)) continue;
    const path = join(root, entry.name);
    const st = await lstat(path).catch((e: NodeJS.ErrnoException) => { if (e.code !== "ENOENT") throw e; });
    if (!st || !st.isFile() || now.getTime() - st.mtimeMs <= STALE_MS) continue;
    const keep = await withSpace({ spaceIds: [spaceId!], userId: null }, async tx => {
      const [f] = await tx.select({ state: files.state, attempt: files.attempt, path: files.relativePath })
        .from(files).where(and(eq(files.id, id!), eq(files.spaceId, spaceId!)));
      return !!f && f.attempt === attempt && (f.state === "running" || (f.state === "ready" && f.path === entry.name));
    }, on);
    if (!keep) { await unlink(path).catch((e: NodeJS.ErrnoException) => { if (e.code !== "ENOENT") throw e; }); count++; }
  }
  return count;
}
/** Short scoped database batches, followed by filesystem cleanup outside their transactions. */
export async function purgeReportFiles(on: Tx, now = new Date()): Promise<{ removed: number }> {
  let last: string | undefined, removed = 0;
  for (;;) {
    const page = await on.select({ id: spaces.id }).from(spaces).where(last ? gt(spaces.id, last) : undefined).orderBy(spaces.id).limit(100);
    for (const { id: spaceId } of page) {
      await withSpace({ spaceIds: [spaceId], userId:null }, tx => recoverDeliveries(tx,spaceId,now),on);
      for (;;) {
        const batch = await withSpace({ spaceIds: [spaceId], userId: null }, async tx => {
          const expired = and(ne(files.state, "expired"), lte(files.expiresAt, now));
          const stale = and(eq(files.state, "running"), lt(files.heartbeatAt, new Date(now.getTime() - STALE_MS)));
          const found = await tx.select({ id: files.id, attempt: files.attempt, expiresAt: files.expiresAt }).from(files)
            .where(and(eq(files.spaceId, spaceId), or(expired, stale))).orderBy(files.id).limit(100).for("update", { skipLocked: true });
          for (const f of found) {
            const expire = f.expiresAt <= now;
            await tx.update(files).set({ state: expire ? "expired" : "queued", attempt: null, heartbeatAt: null, checksum: null, relativePath: null, bytes: 0 })
              .where(and(eq(files.spaceId, spaceId), eq(files.id, f.id)));
            await tx.delete(rows).where(and(eq(rows.spaceId, spaceId), eq(rows.fileId, f.id)));
            if (!expire) await enqueue(QUEUES.reportMake, { spaceId, fileId: f.id }, { key: f.id, tx });
          }
          return found;
        }, on);
        for (const f of batch) if (f.attempt) removed += await removeArtifact(spaceId, f.id, f.attempt);
        if (batch.length < 100) break;
      }
    }
    if (page.length < 100) break;
    last = page.at(-1)!.id;
  }
  return { removed: removed + await removeOrphans(on, now) };
}
