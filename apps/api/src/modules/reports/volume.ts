import { SQL } from "bun";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, stat, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { reportConfig } from "../../kernel/config";
import { db, type Tx } from "../../kernel/db";
import { ApiError } from "../../kernel/errors";
import { xactLock } from "../../kernel/locks";
import { reportStorageBinding } from "./schema";

const marker = ".report-volume";
export class VolumeUnavailable extends ApiError {
  constructor() { super("unavailable"); }
}

async function identity(path: string) {
  const handle = await open(join(path, marker), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = await handle.stat();
    if (!st.isFile() || (st.mode & 0o777) !== 0o600 || st.size !== 36) throw new VolumeUnavailable();
    const id = await handle.readFile("utf8");
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)) throw new VolumeUnavailable();
    return id;
  } finally { await handle.close(); }
}

/** Resolve child operations through the open directory, even if the configured path is replaced mid-operation. */
async function pinDirectory(root: string) {
  const dir = await open(root, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const st = await dir.stat({ bigint: true });
    if (!st.isDirectory() || (st.mode & 0o777n) !== 0o700n) throw new VolumeUnavailable();
    const path = process.platform === "darwin" ? `/.vol/${st.dev}/${st.ino}` : `/proc/self/fd/${dir.fd}`;
    const same = (s: { dev: bigint; ino: bigint; mode: bigint }) => s.dev === st.dev && s.ino === st.ino && (s.mode & 0o777n) === 0o700n;
    if (!same(await stat(path, { bigint: true }))) throw new VolumeUnavailable();
    const matches = () => lstat(root, { bigint: true }).then(same, () => false);
    return { root, path, dir, matches };
  } catch (e) { await dir.close(); throw e; }
}

async function publishMarker(path: string) {
  const temp = join(path, ".provision-" + crypto.randomUUID());
  const handle = await open(temp, "wx", 0o600);
  try {
    await handle.writeFile(crypto.randomUUID());
    await handle.sync();
    await link(temp, join(path, marker)).catch((e: NodeJS.ErrnoException) => { if (e.code !== "EEXIST") throw e; });
  } finally { await handle.close(); await unlink(temp); }
}

async function boundId(on: Tx) {
  return (await on.select({ id: reportStorageBinding.volumeId }).from(reportStorageBinding).limit(1))[0]?.id;
}

/** Explicit provisioner only. A bound DB never creates a missing marker or adopts a replacement. */
export function provisionReportVolume(root: string, on: Tx) {
  return on.transaction(async tx => {
    await xactLock(tx, "reportStorage");
    const expected = await boundId(tx);
    if (!expected) await mkdir(root, { recursive: true, mode: 0o700 });
    const pin = await pinDirectory(root);
    try {
      if (!expected) { await publishMarker(pin.path); await pin.dir.sync(); }
      const id = await identity(pin.path);
      if ((expected && expected !== id) || !await pin.matches()) throw new VolumeUnavailable();
      if (!expected) await tx.insert(reportStorageBinding).values({ volumeId: id });
      return id;
    } finally { await pin.dir.close(); }
  });
}

export async function pinReportVolume(root: string, expected: string, writable = false) {
  const pin = await pinDirectory(root);
  const current = async () => await pin.matches() && (await identity(pin.path).catch(() => null)) === expected;
  const check = async () => { if (!await current()) throw new VolumeUnavailable(); };
  try {
    await check();
    if (writable) {
      const name = join(pin.path, ".probe-" + crypto.randomUUID());
      const handle = await open(name, "wx", 0o600);
      try { await handle.writeFile("1"); } finally { await handle.close(); await unlink(name); }
      await check();
    }
    return { id: expected, path: pin.path, root, current, check, sync: () => pin.dir.sync(), close: () => pin.dir.close() };
  } catch (e) { await pin.dir.close(); throw e; }
}

export type ReportVolume = Awaited<ReturnType<typeof pinReportVolume>>;

async function boundLocation(on: Tx) {
  const root = reportConfig().REPORT_ROOT?.trim();
  if (!root) return null;
  // A locked or unavailable optional table must yield the pooled connection to unrelated work.
  const id = await on.transaction(async tx => {
    await tx.execute(sql`set local statement_timeout = '200ms'`);
    return boundId(tx);
  }).catch(() => null);
  return id ? { root: resolve(root), id } : null;
}

export async function boundVolume(on: Tx, writable = false): Promise<ReportVolume | null> {
  const location = await boundLocation(on);
  return location && pinReportVolume(location.root, location.id, writable).catch(() => null);
}

export async function probeWorkerStorage(on: Tx, generate: boolean) {
  const location = await boundLocation(on);
  if (!location) return null;
  const pin = (write: boolean) => pinReportVolume(location.root, location.id, write).catch(() => null);
  const writable = generate ? await pin(true) : null;
  const accessible = writable ?? await pin(false);
  if (!accessible) return null;
  try { return { id: accessible.id, writable: !!writable }; } finally { await accessible.close(); }
}

export async function reportVolume(writable = false, on: Tx = db) {
  const pin = await boundVolume(on, writable);
  if (!pin) return null;
  try { return { root: pin.root, id: pin.id }; } finally { await pin.close(); }
}

if (import.meta.main) {
  const root = reportConfig().REPORT_ROOT?.trim();
  if (root) {
    const url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
    if (!url) throw new VolumeUnavailable();
    const owner = new SQL(url, { max: 1 });
    try { await provisionReportVolume(resolve(root), drizzle({ client: owner })); }
    catch { console.error("Report storage could not be provisioned."); process.exitCode = 1; }
    finally { await owner.close(); }
  }
}
