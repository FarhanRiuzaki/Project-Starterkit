import { and, eq } from "drizzle-orm";
import { db } from "../../kernel/db";
import { listenSignal } from "../../kernel/db-signal";
import { ApiError } from "../../kernel/errors";
import { type Ctx, sessions, sessionLive } from "../auth";
import { users } from "../users";
import { INBOX_CHANNEL } from "./realtime";

const HEARTBEAT_MS = 15_000;
const LIFETIME_MS = 300_000;
const streams = new Map<() => void, string>();

/** Active connections only, never durable/shared business state. Called before the API pool shuts down. */
export function closeNotificationStreams(): void { for (const close of streams.keys()) close(); }

/** Revalidate without extending the idle session just because a browser has a stream open. */
async function live(ctx: Ctx): Promise<boolean> {
  const rows = await db.select({ id: sessions.id }).from(sessions).innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, ctx.sid), eq(users.id, ctx.user.id), sessionLive(), eq(users.isActive, true), eq(users.mustChangePassword, false)));
  return rows.length === 1;
}

/** Recipient-only invalidation stream. Reconnect always resyncs durable state; there is no lossy event replay cursor. */
export async function notificationStream(ctx: Ctx, request: Request): Promise<Response> {
  if (streams.size >= 2048 || [...streams.values()].filter(id => id === ctx.user.id).length >= 8) {
    throw new ApiError("rate_limited", "Too many notification connections. Close an unused tab and try again.");
  }
  let stopped = false, pending = false, checking = false;
  let controller: ReadableStreamDefaultController<Uint8Array>;
  let subscription: Awaited<ReturnType<typeof listenSignal>> | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let lifetime: ReturnType<typeof setTimeout> | undefined;
  let release: () => void;
  const ended = new Promise<void>(resolve => { release = resolve; });
  const encoder = new TextEncoder();
  function close() {
    if (stopped) return;
    stopped = true;
    clearInterval(heartbeat); clearTimeout(lifetime);
    request.signal.removeEventListener("abort", close);
    streams.delete(close);
    release();
    void subscription?.unlisten().catch(() => undefined);
    try { controller.close(); } catch { /* Body cancellation may already have closed it. */ }
  }
  const body = new ReadableStream<Uint8Array>({ start(c) { controller = c; }, cancel: close }, { highWaterMark: 8 });
  function send(frame: string) {
    if (stopped) return;
    // A slow reader reconnects and resyncs instead of growing an unbounded queue.
    if ((controller.desiredSize ?? 0) <= 0) { close(); return; }
    controller.enqueue(encoder.encode(frame));
  }
  async function flush() {
    if (checking || stopped) return;
    checking = true;
    try {
      do {
        const changed = pending; pending = false;
        if (!(await live(ctx))) { send("event: session-ended\ndata: {}\n\n"); close(); return; }
        send(changed ? "event: sync\ndata: {}\n\n" : ": keepalive\n\n");
      } while (pending && !stopped);
    } catch { close(); }
    finally { checking = false; }
  }
  function sync() { pending = true; void flush(); }
  streams.set(close, ctx.user.id);
  request.signal.addEventListener("abort", close, { once: true });
  // Also bounds a failed initial LISTEN handshake; a late subscription is immediately released below.
  lifetime = setTimeout(close, 10_000);
  if (request.signal.aborted) close();
  try {
    const listening = listenSignal(INBOX_CHANNEL, id => { if (id === ctx.user.id) sync(); }, sync).then(async value => {
      subscription = value;
      if (stopped) await subscription.unlisten();
    });
    await Promise.race([listening, ended]);
    if (!stopped) {
      clearTimeout(lifetime);
      lifetime = setTimeout(close, LIFETIME_MS);
      heartbeat = setInterval(() => void flush(), HEARTBEAT_MS);
    }
  } catch (e) { close(); throw e; }
  return new Response(body, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-store, no-transform" } });
}
