import { afterEach, describe, expect, it, vi } from "vitest";

const TOKEN = vi.hoisted(() => (process.env.INTERNAL_API_TOKEN = "i".repeat(40)));

import { fakeApi } from "@/test/session";
import { backend, backendJson, INTERNAL_COPY } from "./backend";
import { DEV_API_BASE_URL } from "./config";
import { log } from "./logger";

const refused = () => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:4000"), { code: "ECONNREFUSED" }) });
const errorOf = async (r: Response) => ((await r.json()) as { error: { code: string; message: string } }).error;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("backend", () => {
  it("grants the report download body ten minutes after a bounded handshake", async () => {
    const deadline = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => new AbortController().signal);
    vi.useFakeTimers();
    const seen = fakeApi(() => new Response("file"));
    const browser = new AbortController();
    const id = "f0000000-0000-4000-8000-000000000001";
    const path = "/v1/spaces/" + id + "/reports/files/" + id + "/download";
    await backend(path + "?cache=0", { req: { headers: new Headers(), signal: browser.signal } });
    await vi.advanceTimersByTimeAsync(11000);
    expect(seen[0]!.signal.aborted).toBe(false);
    browser.abort();
    expect(seen[0]!.signal.aborted).toBe(true);
    expect(deadline).toHaveBeenLastCalledWith(600000);
    for (const other of [path + "/other", path.replace(id, "bad")]) {
      await backend(other);
      expect(deadline).toHaveBeenLastCalledWith(10000);
    }
    await backend(path, { method: "POST" });
    expect(deadline).toHaveBeenLastCalledWith(10000);
  });

  it("streams the last second of a ten-minute transfer even after a nine-second report handshake", async () => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => {
      const timer = new AbortController();
      setTimeout(() => timer.abort(new DOMException("Body deadline", "TimeoutError")), ms);
      return timer.signal;
    });
    const canceled = vi.fn();
    let source!: ReadableStreamDefaultController<Uint8Array>;
    fakeApi(async req => {
      await new Promise<void>(resolve => setTimeout(resolve, 9000));
      return new Response(new ReadableStream<Uint8Array>({
        start(c) {
          source = c;
          req.signal.addEventListener("abort", () => { canceled(); c.error(req.signal.reason); }, { once: true });
        },
        cancel: canceled,
      }), { headers: { "content-disposition": 'attachment; filename="fixture.csv"', "cache-control": "private, no-store" } });
    });
    const id = "f0000000-0000-4000-8000-000000000001";
    const response = backend("/v1/spaces/" + id + "/reports/files/" + id + "/download");
    await vi.advanceTimersByTimeAsync(9000);
    const received = await response;
    expect(received.headers.get("content-disposition")).toBe('attachment; filename="fixture.csv"');
    expect(received.headers.get("cache-control")).toBe("private, no-store");
    const reader = received.body!.getReader();
    await vi.advanceTimersByTimeAsync(599999);
    expect(canceled).not.toHaveBeenCalled();
    source.enqueue(Uint8Array.of(42));
    expect(await reader.read()).toEqual({ done: false, value: Uint8Array.of(42) });
    const blocked = expect(reader.read()).rejects.toMatchObject({ name: "TimeoutError" });
    await vi.advanceTimersByTimeAsync(1);
    await blocked;
    expect(canceled).toHaveBeenCalledTimes(1);
  });

  it("GET notification streams outlive 10 seconds and browser disconnect aborts the upstream body", async () => {
    vi.useFakeTimers();
    const deadlines = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => new AbortController().signal);
    const seen = fakeApi(() => new Response(": connected\n\n", { headers: { "content-type": "text/event-stream" } }));
    const browser = new AbortController();
    await backend("/v1/notifications/stream", { req: new Request("http://local/api/notifications/stream", { signal: browser.signal }) });
    await vi.advanceTimersByTimeAsync(11_000);
    expect(seen[0]!.signal.aborted).toBe(false);
    expect(deadlines).toHaveBeenLastCalledWith(360_000);
    browser.abort();
    expect(seen[0]!.signal.aborted).toBe(true);
    await backend("/v1/notifications/summary");
    expect(deadlines).toHaveBeenLastCalledWith(10_000);
    await backend("/v1/notifications/stream", { method: "POST" });
    expect(deadlines).toHaveBeenLastCalledWith(10_000);
  });

  it.each(["/v1/notifications/stream", "/v1/spaces/f0000000-0000-4000-8000-000000000001/reports/files/f0000000-0000-4000-8000-000000000002/download"])("a stalled stream handshake on %s still times out after 10 seconds", async path => {
    vi.useFakeTimers();
    vi.spyOn(log, "error").mockImplementation(() => undefined);
    fakeApi(r => new Promise<Response>((_, reject) => r.signal.addEventListener("abort", () => reject(new DOMException("Timeout", "AbortError")))));
    const pending = backend(path);
    await vi.advanceTimersByTimeAsync(10_001);
    expect((await pending).status).toBe(500);
  });

  it("sends X-Internal-Token and client headers", async () => {
    const seen = fakeApi(() => Response.json({ ok: true }));
    const req = new Request("http://c/api/users", { headers: { "user-agent": "Browser/1", "x-forwarded-for": "9.9.9.9" } });
    await backend("/v1/users?page=2", { token: "tok", challenge: "ch", req });
    await backend("/v1/me/password", { method: "POST", body: '{"a":1}', contentType: "application/json" });
    const [get, post] = seen;
    expect(get!.url).toBe(`${DEV_API_BASE_URL}/v1/users?page=2`);
    expect(get!.method).toBe("GET");
    expect(Object.fromEntries(get!.headers)).toMatchObject({
      "x-internal-token": TOKEN, authorization: "Bearer tok", "x-auth-challenge": "ch",
      "x-client-ip": "unknown", // X-Forwarded-For counts only with TRUSTED_PROXY
      "x-client-ua": "Browser/1",
    });
    expect(get!.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    expect(post!.method).toBe("POST");
    expect(post!.headers.get("authorization")).toBeNull();
    expect(post!.headers.get("x-auth-challenge")).toBeNull();
    expect(post!.headers.get("content-type")).toBe("application/json");
    expect(await post!.text()).toBe('{"a":1}');
    expect(post!.headers.get("x-request-id")).not.toBe(get!.headers.get("x-request-id"));
  });

  it("GET retries once on ECONNREFUSED, POST never", async () => {
    const err = vi.spyOn(log, "error").mockImplementation(() => undefined);
    let n = 0;
    fakeApi(() => { n++; throw refused(); });
    const get = await backend("/v1/users");
    expect(n).toBe(2);
    expect(get.status).toBe(500);
    expect(await errorOf(get)).toEqual({ code: "internal", message: INTERNAL_COPY });
    n = 0;
    const post = await backend("/v1/users", { method: "POST", body: "{}" });
    expect(n).toBe(1);
    expect(post.status).toBe(500);
    expect(err).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(err.mock.calls)).not.toContain(TOKEN);

    n = 0;
    fakeApi(() => (++n === 1 ? Promise.reject(refused()) : Response.json({ ok: true })));
    expect((await backend("/v1/me")).status).toBe(200); // the retry answered
    expect(n).toBe(2);
  });

  it("a timeout is not retried and answers the fixed 500", async () => {
    vi.spyOn(log, "error").mockImplementation(() => undefined);
    let n = 0;
    fakeApi(() => { n++; throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); });
    const r = await backend("/v1/users");
    expect(n).toBe(1);
    expect(r.status).toBe(500);
    expect((await errorOf(r)).code).toBe("internal");
  });

  it("backendJson: the status, and the JSON of a 2xx answer only", async () => {
    fakeApi((r) => (r.url.endsWith("/v1/me") ? Response.json({ id: "1" }) : Response.json({ error: { code: "not_found", message: "x" } }, { status: 404 })));
    expect(await backendJson("/v1/me")).toEqual({ status: 200, data: { id: "1" } });
    expect(await backendJson("/v1/roles/x")).toEqual({ status: 404, data: null });
  });
});
