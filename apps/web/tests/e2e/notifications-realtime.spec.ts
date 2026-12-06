import { expect, test } from "@playwright/test";
import { AUTH_STATE } from "./global-setup";
import { csrfOf } from "./helpers";

test.use({ storageState: AUTH_STATE });
test("SSE stays connected past BFF timeout, pushes immediately without polling, and resyncs after offline", async ({ page, context }) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    const state = { connections: 0, syncs: 0 };
    Object.assign(window, { notificationLiveTest: state });
    const Native = window.EventSource;
    window.EventSource = class extends Native {
      constructor(url: string | URL, config?: EventSourceInit) {
        super(url, config);
        state.connections++;
        this.addEventListener("sync", () => { state.syncs++; });
      }
    };
  });
  const state = () => page.evaluate(() => (window as unknown as { notificationLiveTest: { connections: number; syncs: number } }).notificationLiveTest);
  let summaryReads = 0;
  page.on("request", request => { if (new URL(request.url()).pathname === "/api/notifications/summary") summaryReads++; });
  await page.goto("/workflows");
  await expect.poll(async () => (await state()).syncs).toBeGreaterThan(0);
  await expect.poll(() => summaryReads).toBeGreaterThan(0);
  // Observe beyond both the old BFF 10 s deadline and the old browser 15 s polling interval.
  const reads = summaryReads;
  await page.waitForTimeout(17_000);
  expect(summaryReads).toBe(reads);
  expect((await state()).connections).toBe(1);
  const headers = { "x-csrf-token": await csrfOf(page) };
  const created = await page.request.post("/api/workflows", { headers, data: { spec: { name: `Realtime ${Date.now()}`,
    levels: [{ name: "Review", groups: [{ roles: ["Admin"], users: [], need: { kind: "any" } }] }] } } });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  try {
    expect((await page.request.post(`/api/workflows/${id}/draft/submit`, { headers })).ok()).toBe(true);
    const before = (await state()).syncs;
    const started = Date.now();
    expect((await page.request.post(`/api/workflows/${id}/review/approve`, { headers, data: { override: true, comment: "Realtime verification" } })).ok()).toBe(true);
    await expect.poll(async () => (await state()).syncs, { timeout: 5000 }).toBeGreaterThan(before);
    await expect(page.locator('[data-slot="notification-count"]')).toBeVisible();
    test.info().annotations.push({ type: "push-latency-ms", description: String(Date.now() - started) });

    await context.setOffline(true);
    const summary = await (await page.request.get("/api/notifications/summary")).json();
    expect((await page.request.post("/api/notifications/read-all", { headers, data: { snapshot: summary.snapshot } })).ok()).toBe(true);
    const syncs = (await state()).syncs;
    await context.setOffline(false);
    await expect.poll(async () => (await state()).syncs, { timeout: 5000 }).toBeGreaterThan(syncs);
    await expect(page.locator('[data-slot="notification-count"]')).toHaveCount(0);
  } finally {
    await context.setOffline(false);
    await page.request.post(`/api/workflows/${id}/archive`, { headers });
  }
});
