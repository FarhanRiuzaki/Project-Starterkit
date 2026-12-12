import { constants } from "node:fs";
import { link, lstat, mkdir, open, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { ApiError } from "../../kernel/errors";
import { reportConfig } from "../../kernel/config";

const marker = ".report-volume";
const unavailable = () => new ApiError("unavailable");
async function directory(root: string) {
  const st = await lstat(root);
  if (!st.isDirectory() || (st.mode & 0o777) !== 0o700) throw unavailable();
}
async function identity(root: string) {
  await directory(root);
  const handle = await open(join(root, marker), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = await handle.stat();
    if (!st.isFile() || (st.mode & 0o777) !== 0o600 || st.size !== 36) throw unavailable();
    const id = await handle.readFile("utf8");
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)) throw unavailable();
    return id;
  } finally { await handle.close(); }
}

/** Explicit operator/setup action only. Publish a complete identity atomically, preserving an existing volume. */
export async function provisionReportVolume(root: string) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  await directory(root);
  const temp = join(root, ".provision-" + crypto.randomUUID());
  const handle = await open(temp, "wx", 0o600);
  try {
    await handle.writeFile(crypto.randomUUID());
    await handle.sync();
    await link(temp, join(root, marker)).catch((err: NodeJS.ErrnoException) => { if (err.code !== "EEXIST") throw err; });
  } finally { await handle.close(); await unlink(temp); }
  const dir = await open(root, "r");
  try { await dir.sync(); } finally { await dir.close(); }
  return identity(root);
}

export async function reportVolume(writable = false) {
  const configured = reportConfig().REPORT_ROOT?.trim();
  if (!configured) return null;
  const root = resolve(configured);
  try {
    const id = await identity(root);
    if (writable) {
      const path = join(root, ".probe-" + crypto.randomUUID());
      const handle = await open(path, "wx", 0o600);
      try { await handle.writeFile("1"); } finally { await handle.close(); await unlink(path); }
    }
    return { root, id };
  } catch { return null; }
}

export async function privateRoot() {
  const volume = await reportVolume();
  if (!volume) throw unavailable();
  return volume.root;
}

if (import.meta.main) {
  const root = reportConfig().REPORT_ROOT?.trim();
  if (root) {
    try { await provisionReportVolume(resolve(root)); }
    catch { console.error("Report storage could not be provisioned."); process.exitCode = 1; }
  }
}
