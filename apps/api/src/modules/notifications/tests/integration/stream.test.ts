import { afterEach, beforeEach, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { call, resetData, signIn, api, request } from "../../../../../test/helpers/app";
import { db } from "../../../../kernel/db";
import { resolveSession, sessions } from "../../../auth";
import { users } from "../../../users";
import { inboxChanged } from "../../realtime";
import { notificationEvents, notificationItems } from "../../schema";
import { closeNotificationStreams } from "../../stream";
import { fanoutNotification } from "../../worker";

beforeEach(resetData);
afterEach(closeNotificationStreams);
async function next(reader: Pick<ReadableStreamDefaultReader<Uint8Array>, "read">) {
  let timer: ReturnType<typeof setTimeout>;
  try {
    const chunk = await Promise.race([reader.read(), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("SSE frame timed out")), 2000); })]);
    return chunk.done ? "closed" : new TextDecoder().decode(chunk.value);
  } finally { clearTimeout(timer!); }
}
async function open(token: string) {
  const response = await call("GET", "/v1/notifications/stream", { token });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  expect(response.headers.get("cache-control")).toContain("no-store");
  const reader = response.body!.getReader();
  expect(await next(reader)).toBe("event: sync\ndata: {}\n\n");
  return reader;
}

it("guards the stream, limits live connections, and releases capacity on cancellation", async () => {
  expect((await call("GET", "/v1/notifications/stream")).status).toBe(401);
  expect((await request(api(), "/v1/notifications/stream")).status).toBe(401);
  const token = await signIn("viewer");
  const readers = [];
  for (let i = 0; i < 8; i++) readers.push(await open(token));
  expect((await call("GET", "/v1/notifications/stream", { token })).status).toBe(429);
  await readers.pop()!.cancel();
  await (await open(token)).cancel();
  for (const reader of readers) await reader.cancel();
  const auth = (await resolveSession(token))!;
  await db.update(users).set({ mustChangePassword: true }).where(eq(users.id, auth.user.id));
  expect((await call("GET", "/v1/notifications/stream", { token })).status).toBe(403);
});

it("signals only the recipient after commit, never on rollback or to another recipient", async () => {
  const token = await signIn("viewer"), other = await signIn("admin");
  const auth = (await resolveSession(token))!;
  const mine = await open(token), theirs = await open(other);
  const observed: string[] = [];
  const watch = next(mine).then(frame => observed.push(frame));
  await expect(db.transaction(async tx => { await inboxChanged(tx, auth.user.id); throw new Error("rollback"); })).rejects.toThrow("rollback");
  await Bun.sleep(80);
  expect(observed).toEqual([]);
  await db.transaction(async tx => {
    await inboxChanged(tx, auth.user.id);
    await Bun.sleep(80);
    expect(observed).toEqual([]);
  });
  await watch;
  expect(observed).toEqual(["event: sync\ndata: {}\n\n"]);
  await theirs.cancel();
  expect(await next(theirs)).toBe("closed"); // no queued frame belonging to viewer
  await mine.cancel();
});

it("real delivery and read/preference mutations push across sessions; reconnect starts with a durable resync", async () => {
  const maker = await signIn("admin"), checker = await signIn("twofa");
  const a = await open(checker), b = await open(checker);
  const w = await (await call("POST", "/v1/workflows", { token: maker, body: { spec: { name: "Realtime", levels: [{ name: "Review", groups: [{ roles: ["Admin"], users: [], need: { kind: "any" } }] }] } } })).json() as { id: string };
  await call("POST", `/v1/workflows/${w.id}/draft/submit`, { token: maker });
  const [event] = await db.select().from(notificationEvents).where(eq(notificationEvents.subjectId, w.id));
  await fanoutNotification(db, { eventId: event!.id, spaceId: null });
  expect(await next(a)).toContain("event: sync"); expect(await next(b)).toContain("event: sync");
  const auth = (await resolveSession(checker))!;
  const [item] = await db.select().from(notificationItems).where(eq(notificationItems.recipientId, auth.user.id));
  expect(item).toBeDefined();
  await call("PATCH", `/v1/notifications/${item!.id}`, { token: checker, body: { action: "read", version: 1 } });
  expect(await next(a)).toContain("event: sync"); expect(await next(b)).toContain("event: sync");
  const prefs = await (await call("GET", "/v1/notifications/preferences", { token: checker })).json() as Record<string, unknown>;
  await call("PUT", "/v1/notifications/preferences", { token: checker, body: { ...prefs, animateBell: false } });
  expect(await next(a)).toContain("event: sync"); expect(await next(b)).toContain("event: sync");
  await a.cancel(); await b.cancel();
  await call("PATCH", `/v1/notifications/${item!.id}`, { token: checker, body: { action: "unread", version: 2 } });
  await (await open(checker)).cancel();
  expect(await (await call("GET", "/v1/notifications/summary", { token: checker })).json()).toMatchObject({ unread: 1 });
});

it("stops before emitting further updates to a revoked session or deactivated user", async () => {
  for (const mode of ["session", "user"] as const) {
    const token = await signIn("viewer");
    const auth = (await resolveSession(token))!;
    const reader = await open(token);
    if (mode === "session") await db.delete(sessions).where(eq(sessions.id, auth.sid));
    else await db.update(users).set({ isActive: false }).where(eq(users.id, auth.user.id));
    await db.transaction(tx => inboxChanged(tx, auth.user.id));
    expect(await next(reader)).toBe("event: session-ended\ndata: {}\n\n");
    expect(await next(reader)).toBe("closed");
  }
});
