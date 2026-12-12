import { createHash } from "node:crypto";
import { posix } from "node:path";
import { Client, type SFTPWrapper, type Stats } from "ssh2";
import { safeEqual } from "../../kernel/crypto";
import { allowHost } from "./destinations";
import type { FileRow } from "./file-access";
import type { Endpoint } from "./schema";
import type { SendRow } from "./sends";
import type { Tx } from "../../kernel/db";
import { openArtifact } from "./storage";

export class TransportUnavailable extends Error {}
export class DeliveryRefused extends Error {}
type Result<T> = (error: Error | undefined | null, value: T) => void;
const reply = <T>(start: (done: Result<T>) => void) =>
  new Promise<T>((resolve, reject) => start((error, value) => (error ? reject(error) : resolve(value))));
const ack = (start: (done: (error?: Error | null) => void) => void) =>
  new Promise<void>((resolve, reject) => start((error) => (error ? reject(error) : resolve())));

export async function withSftp<T>(
  endpoint: Endpoint,
  credentials: { username: string; password: string },
  signal: AbortSignal,
  run: (sftp: SFTPWrapper, connected: AbortSignal) => Promise<T>
) {
  allowHost(endpoint.host);
  signal.throwIfAborted();
  const client = new Client();
  const abort = () => client.destroy();
  signal.addEventListener("abort", abort, { once: true });
  let hostRejected = false;
  let setupDeadline: ReturnType<typeof setTimeout> | undefined;
  try {
    const sftp = await new Promise<SFTPWrapper>((resolve, reject) => {
      const unavailable = () => reject(new TransportUnavailable());
      // SSH readyTimeout ends at authentication; the SFTP version exchange also has to complete.
      setupDeadline = setTimeout(() => {
        unavailable();
        client.destroy();
      }, 10_000);
      client
        .on("error", (err: Error & { level?: string }) => {
          if (hostRejected || err.level === "client-authentication")
            reject(new DeliveryRefused("Verify the destination host key and credentials."));
          else unavailable();
        })
        .once("close", unavailable)
        .once("ready", () => client.sftp((error, channel) => (error ? unavailable() : resolve(channel))));
      client.connect({
        host: endpoint.host,
        port: endpoint.port,
        ...credentials,
        readyTimeout: 10_000,
        hostVerifier: (key: Buffer) => {
          hostRejected = !safeEqual(endpoint.fingerprint, "SHA256:" + createHash("sha256").update(key).digest("base64").replace(/=+$/, ""));
          return !hostRejected;
        },
      });
    });
    clearTimeout(setupDeadline);
    const closed = new AbortController();
    const connected = AbortSignal.any([signal, closed.signal]);
    const disconnected = new Promise<never>((_, reject) => {
      const unavailable = () => {
        closed.abort();
        reject(new TransportUnavailable());
      };
      client.once("close", unavailable);
      sftp.once("close", unavailable).once("end", unavailable).once("error", unavailable);
    });
    return await Promise.race([
      disconnected,
      (async () => {
        const real = await reply<string>((cb) => sftp.realpath(endpoint.directory, cb));
        if (real !== endpoint.directory) throw new DeliveryRefused("Use the canonical directory on the destination server.");
        return run(sftp, connected);
      })(),
    ]);
  } finally {
    clearTimeout(setupDeadline);
    signal.removeEventListener("abort", abort);
    client.destroy();
  }
}
const remotePath = (s: SendRow) => posix.join(s.endpoint.directory, s.filename);
export async function upload(
  sftp: SFTPWrapper,
  s: SendRow,
  file: FileRow,
  signal: AbortSignal,
  beforePublish: () => Promise<void>,
  published: () => Promise<void>,
  on: Tx
) {
  const temp = posix.join(s.endpoint.directory, ".report-" + s.attempt + ".part");
  const source = await openArtifact(file, on);
  let cleanupSafe = false;
  try {
    const handle = await reply<Buffer>((cb) => sftp.open(temp, "wx", 0o600, cb));
    cleanupSafe = true;
    const reader = source.stream().getReader(),
      hash = createHash("sha256");
    let offset = 0;
    try {
      for (;;) {
        signal.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        hash.update(chunk);
        await ack((cb) => sftp.write(handle, chunk, 0, chunk.length, offset, cb));
        offset += chunk.length;
      }
    } finally {
      await reader.cancel();
    }
    await ack((cb) => sftp.close(handle, cb));
    if (offset !== s.bytes || hash.digest("hex") !== s.checksum) throw new DeliveryRefused("The generated file failed its checksum check.");
    await beforePublish();
    signal.throwIfAborted();
    // After the request might have left the client, preserve evidence until ACK commits.
    cleanupSafe = false;
    try {
      await ack((cb) => sftp.ext_openssh_hardlink(temp, remotePath(s), cb));
    } catch (error) {
      if (error instanceof Error && error.message === "Server does not support this extended request") {
        cleanupSafe = true;
        throw new DeliveryRefused("This server must support the OpenSSH hardlink extension.");
      }
      const code = (error as NodeJS.ErrnoException).code;
      if (typeof code === "number" && [2, 3, 4, 8, 11].includes(code)) {
        cleanupSafe = true;
        throw new DeliveryRefused("The server refused publication. Check the filename, directory permissions and hardlink support.");
      }
      throw error;
    }
    await published();
    cleanupSafe = true;
  } finally {
    await source.close();
    if (cleanupSafe && !signal.aborted) await ack((cb) => sftp.unlink(temp, cb)).catch(() => undefined);
  }
}
export async function matchingRemote(sftp: SFTPWrapper, s: SendRow, signal: AbortSignal) {
  const path = remotePath(s);
  const stat = await reply<Stats>((cb) => sftp.lstat(path, cb)).catch((error: { code?: number }) => {
    if (error.code === 2) return null;
    throw error;
  });
  if (!stat) return "missing";
  if (!stat.isFile() || stat.size !== s.bytes) return "different";
  const handle = await reply<Buffer>((cb) => sftp.open(path, "r", cb));
  try {
    const st = await reply<Stats>((cb) => sftp.fstat(handle, cb));
    if (!st.isFile() || st.size !== s.bytes) return "different";
    const hash = createHash("sha256"),
      buffer = Buffer.alloc(32_768);
    let position = 0;
    while (position < s.bytes) {
      signal.throwIfAborted();
      const n = await reply<number>((cb) => sftp.read(handle, buffer, 0, Math.min(buffer.length, s.bytes - position), position, cb));
      if (!n) return "different";
      hash.update(buffer.subarray(0, n));
      position += n;
    }
    return hash.digest("hex") === s.checksum ? "matching" : "different";
  } finally {
    await ack((cb) => sftp.close(handle, cb));
  }
}
