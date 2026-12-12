import { and, eq, gt, inArray, lt, lte, ne, or } from "drizzle-orm";
import { lstat, opendir, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { Tx } from "../../kernel/db";
import { enqueue, QUEUES } from "../../kernel/jobs";
import { isUuid } from "../../kernel/parse";
import { spaces, withSpace } from "../spaces";
import { recoverDeliveries } from "./delivery";
import { STALE_MS } from "./make";
import { reportFiles as files, reportWorkRows as rows } from "./schema";
import { removeArtifact } from "./storage";
import { boundVolume, type ReportVolume } from "./volume";

type Candidate = { spaceId: string; id: string; attempt: string; name: string };
const missing = (e: NodeJS.ErrnoException) => { if (e.code !== "ENOENT") throw e; };

async function discardObsolete(on: Tx, volume: ReportVolume, batch: Candidate[]) {
  let removed = 0;
  for (const [spaceId, candidates] of Map.groupBy(batch, c => c.spaceId)) {
    const ids = [...new Set(candidates.map(c => c.id))];
    const records = await withSpace({ spaceIds: [spaceId], userId: null }, tx => tx
      .select({ id: files.id, state: files.state, attempt: files.attempt, path: files.relativePath }).from(files)
      .where(and(eq(files.spaceId, spaceId), inArray(files.id, ids))), on);
    const current = new Map(records.map(f => [f.id, f]));
    for (const c of candidates) {
      const f = current.get(c.id);
      if (f && f.attempt === c.attempt && (f.state === "running" || (f.state === "ready" && f.path === c.name))) continue;
      if (!await volume.current()) return removed;
      try { await unlink(join(volume.path, c.name)); removed++; } catch (e) { missing(e as NodeJS.ErrnoException); }
    }
  }
  return removed;
}
async function removeOrphans(on: Tx, volume: ReportVolume, now: Date) {
  const pending: Candidate[] = [];
  let count = 0;
  for await (const entry of await opendir(volume.path)) {
    const parts = entry.name.split("."), [spaceId, id, attempt, extension] = parts;
    if (parts.length !== 4 || !spaceId || !id || !attempt || !isUuid(spaceId) || !isUuid(id) || !isUuid(attempt) || !["part", "done"].includes(extension!)) continue;
    const st = await lstat(join(volume.path, entry.name)).catch(missing);
    if (!st || !st.isFile() || now.getTime() - st.mtimeMs <= STALE_MS) continue;
    pending.push({ spaceId: spaceId.toLowerCase(), id: id.toLowerCase(), attempt, name: entry.name });
    if (pending.length === 100) count += await discardObsolete(on, volume, pending.splice(0));
  }
  return count + await discardObsolete(on, volume, pending);
}
/** Short scoped database batches, followed by filesystem cleanup outside their transactions. */
export async function purgeReportFiles(on: Tx, now = new Date()): Promise<{ removed: number }> {
  const volume = await boundVolume(on, true);
  try {
    return await purgeWithVolume(on, volume, now);
  } finally { await volume?.close(); }
}

async function purgeWithVolume(on: Tx, volume: ReportVolume | null, now: Date) {
  let last: string | undefined, removed = 0;
  for (;;) {
    const page = await on.select({ id: spaces.id }).from(spaces).where(last ? gt(spaces.id, last) : undefined).orderBy(spaces.id).limit(100);
    for (const { id: spaceId } of page) {
      await withSpace({ spaceIds: [spaceId], userId:null }, tx => recoverDeliveries(tx,spaceId,now),on);
      if (!volume || !await volume.current()) continue;
      for (;;) {
        if (!await volume.current()) break;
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
        for (const f of batch) if (f.attempt) removed += await removeArtifact(volume, spaceId, f.id, f.attempt);
        if (batch.length < 100) break;
      }
    }
    if (page.length < 100) break;
    last = page.at(-1)!.id;
  }
  return { removed: removed + (volume && await volume.current() ? await removeOrphans(on, volume, now) : 0) };
}
