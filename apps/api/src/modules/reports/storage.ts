import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { Writable } from "node:stream";
import { REPORT_LIMITS } from "@starterkit/shared/reports";
import { boundVolume, VolumeUnavailable, type ReportVolume } from "./volume";
import { db, type Tx } from "../../kernel/db";
import { ApiError, notFound } from "../../kernel/errors";
import { isUuid } from "../../kernel/parse";
import type { FileRow } from "./file-access";

export const MIME = { csv: "text/csv; charset=utf-8", txt: "text/plain; charset=utf-8", pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
export const safeFilename = (value: string, format: keyof typeof MIME) => {
  const cleaned = value.replace(/[^a-zA-Z0-9_ .-]/g, "_").replace(/^\.+|[. ]+$/g, "").slice(0, 140);
  const stem = cleaned.toLowerCase().endsWith("." + format) ? cleaned.slice(0, -(format.length + 1)) : cleaned;
  return (stem || "Report") + "." + format;
};
export function artifactName(spaceId: string, fileId: string, attempt: string) {
  if (![spaceId, fileId, attempt].every(isUuid)) throw new Error("Invalid report attempt identity");
  return [spaceId, fileId, attempt].join(".");
}
export async function removeArtifact(volume: ReportVolume, spaceId: string, fileId: string, attempt: string) {
  const root = volume.path, stem = artifactName(spaceId, fileId, attempt);
  let removed = 0;
  for (const extension of [".part", ".done"]) {
    if (!await volume.current()) break;
    try { await unlink(join(root, stem + extension)); removed++; }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
  }
  return removed;
}
/** The sink counts actual encoded/compressed bytes and hashes precisely what reaches the exclusive attempt file. */
export async function newArtifact(volume: ReportVolume, spaceId: string, fileId: string, attempt: string, signal: AbortSignal) {
  await volume.check();
  const root = volume.path, stem = artifactName(spaceId, fileId, attempt);
  const path = join(root, stem + ".part"), relativePath = stem + ".done";
  const handle = await open(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
  const hash = createHash("sha256");
  let bytes = 0;
  const sink = new Writable({ write(chunk: Buffer, _enc, done) {
    (async () => {
      signal.throwIfAborted();
      if (bytes + chunk.length > REPORT_LIMITS.outputBytes) throw new ArtifactLimit("Output exceeds 256 MiB. Narrow the filters or reduce the columns.");
      let offset = 0;
      while (offset < chunk.length) {
        const { bytesWritten } = await handle.write(chunk, offset, chunk.length - offset);
        if (!bytesWritten) throw new Error("Report storage write failed");
        offset += bytesWritten;
      }
      hash.update(chunk);
      bytes += chunk.length;
    })().then(() => done(), done);
  } });
  sink.on("error", () => {}); // Each writer observes stream errors; avoid an unhandled event during teardown.
  return { sink, async publish() {
    signal.throwIfAborted();
    await handle.sync();
    await handle.close();
    await volume.check();
    await rename(path, join(root, relativePath));
    await volume.sync();
    await volume.check();
    return { bytes, checksum: hash.digest("hex"), relativePath };
  }, async close() { sink.destroy(); await handle.close(); } };
}
export class ArtifactLimit extends Error {}
export async function openArtifact(f: FileRow, on: Tx = db) {
  if (!f.attempt || f.relativePath !== artifactName(f.spaceId, f.id, f.attempt) + ".done") throw notFound("report file");
  const pin = await boundVolume(on);
  if (!pin) throw new VolumeUnavailable();
  const handle = await open(join(pin.path, f.relativePath), constants.O_RDONLY | constants.O_NOFOLLOW)
    .catch(() => { throw notFound("report file"); }).finally(() => pin.close());
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.size !== f.bytes) throw new ApiError("invalid_state", "The report file is unavailable.");
  } catch (e) { await handle.close(); throw e; }
  return { close: () => handle.close(), stream: () => new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = Buffer.allocUnsafe(65536), { bytesRead } = await handle.read(chunk);
        if (bytesRead) controller.enqueue(chunk.subarray(0, bytesRead));
        else { await handle.close(); controller.close(); }
      } catch (e) { await handle.close(); controller.error(e); }
    }, async cancel() { await handle.close(); },
  }) };
}
