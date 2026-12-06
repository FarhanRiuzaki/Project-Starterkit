// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { connectNotificationUpdates } from "./live-connection";

class Source extends EventTarget {
  static all: Source[] = [];
  closed = false;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) { super(); Source.all.push(this); }
  close() { this.closed = true; }
}
let stop: (() => void) | undefined;
beforeEach(() => {
  vi.useFakeTimers(); Source.all = [];
  vi.stubGlobal("EventSource", Source);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
});
afterEach(() => { stop?.(); stop = undefined; vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("refreshes only on push, coalesces bursts and never polls while connected", async () => {
  const refresh = vi.fn(); stop = connectNotificationUpdates(refresh);
  const source = Source.all[0]!;
  expect(source.url).toBe("/api/notifications/stream");
  source.dispatchEvent(new Event("sync")); source.dispatchEvent(new Event("sync"));
  await vi.advanceTimersByTimeAsync(100);
  expect(refresh).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(Source.all).toHaveLength(1);
});

it("reconnects with bounded backoff, resyncs and cleans up timers/listeners", async () => {
  const refresh = vi.fn(); stop = connectNotificationUpdates(refresh);
  Source.all[0]!.onerror!();
  expect(Source.all[0]!.closed).toBe(true);
  await vi.advanceTimersByTimeAsync(1600);
  expect(Source.all).toHaveLength(2);
  Source.all[1]!.dispatchEvent(new Event("sync"));
  await vi.advanceTimersByTimeAsync(100);
  expect(refresh).toHaveBeenCalledTimes(2);
  Source.all[1]!.onerror!(); stop();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(Source.all).toHaveLength(2);
  expect(refresh).toHaveBeenCalledTimes(2);
});

it("disconnects offline/in background and reconnects on resume; an ended session stops retrying", async () => {
  const refresh = vi.fn(); stop = connectNotificationUpdates(refresh);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  window.dispatchEvent(new Event("offline"));
  expect(Source.all[0]!.closed).toBe(true);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  window.dispatchEvent(new Event("online"));
  expect(Source.all).toHaveLength(2);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  expect(Source.all[1]!.closed).toBe(true);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  Source.all[2]!.dispatchEvent(new Event("session-ended"));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(Source.all).toHaveLength(3);
  expect(Source.all[2]!.closed).toBe(true);
  expect(refresh).toHaveBeenCalledTimes(1);
});
